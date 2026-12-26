-- Founder ops command center: daily KPIs and a digest, from real rows only.
--
-- Off until app_settings.founder_ops.enabled is true. Automatic digest generation
-- stays off (auto_digest). Nothing here writes customer or driver screens, creates
-- offers, or stores a placeholder number. A percent with nothing to measure is null.
--
-- Days are Pacific. On time uses the same rule as admin_daily() (0083).
-- Unmet store and product searches need three distinct shoppers and return names
-- or terms only. Problem-report and SLA lists carry ids and kinds, never a person.

insert into public.app_settings (key, value)
values ('founder_ops', '{"enabled": false, "auto_digest": false}')
on conflict (key) do nothing;

create table if not exists private.founder_ops_digests (
  day          date primary key,
  body         jsonb not null,
  generated_at timestamptz not null default now()
);
alter table private.founder_ops_digests enable row level security;
revoke all on table private.founder_ops_digests from public, anon, authenticated;
comment on table private.founder_ops_digests is
  'One founder digest per Pacific day. Written only by generate_founder_ops_digest(). Every number is computed from live rows at generation time.';

create or replace function public.founder_ops_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select (value ->> 'enabled')::boolean
    from public.app_settings
    where key = 'founder_ops'
  ), false);
$$;

comment on function public.founder_ops_enabled() is
  'True only when founder_ops.enabled is true. Default false.';

create or replace function private.founder_ops_auto()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.founder_ops_enabled()
     and coalesce((
       select (value ->> 'auto_digest')::boolean
       from public.app_settings
       where key = 'founder_ops'
     ), false);
$$;

create or replace function private.need_founder_ops()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' and not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if not public.founder_ops_enabled() then
    raise exception 'Founder ops is off' using errcode = 'P0001', hint = 'off';
  end if;
end;
$$;

create or replace function private.founder_ops_bounds(p_day date, out day date, out started timestamptz, out ended timestamptz)
language plpgsql
stable
set search_path = public
as $$
begin
  day := coalesce(p_day, (now() at time zone 'America/Los_Angeles')::date);
  started := day::timestamp at time zone 'America/Los_Angeles';
  ended := (day + 1)::timestamp at time zone 'America/Los_Angeles';
end;
$$;

-- One day's numbers. Called only after the flag and the caller are checked.
create or replace function private.founder_ops_kpis(p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b record;
  v_laundry integer;
  v_retail integer;
  v_timed integer;
  v_on_time integer;
  v_turn_n integer;
  v_turn_median numeric;
  v_open integer;
  v_by_issue jsonb;
  v_stores jsonb;
  v_products jsonb;
  v_sla jsonb;
begin
  select * into b from private.founder_ops_bounds(p_day);

  select count(*)::int into v_laundry
  from public.orders o
  where o.created_at >= b.started and o.created_at < b.ended;

  select (
    (select count(*) from public.shop_orders s
      where s.placed_at >= b.started and s.placed_at < b.ended
        and s.state in ('placed', 'confirmed', 'canceled', 'expired'))
    +
    (select count(*) from public.retail_orders r
      where r.created_at >= b.started and r.created_at < b.ended
        and r.status in ('paid', 'out_for_delivery', 'delivered'))
  )::int into v_retail;

  select
    count(*) filter (where private.stop_on_time(s) is not null)::int,
    count(*) filter (where private.stop_on_time(s))::int
  into v_timed, v_on_time
  from public.stops s
  where s.status = 'completed'
    and s.completed_at >= b.started and s.completed_at < b.ended;

  with intake as (
    select bags.order_id, min(e.created_at) as at
    from public.bag_events e
    join public.bags on bags.id = e.bag_id
    where e.to_status = 'at_washhq'
    group by bags.order_id
  ),
  span as (
    select extract(epoch from (ret.completed_at - coalesce(i.at, o.counted_at))) / 3600.0 as hours
    from public.stops ret
    join public.orders o on o.id = ret.order_id
    left join intake i on i.order_id = o.id
    where ret.kind = 'laundry_return'
      and ret.status = 'completed'
      and ret.completed_at >= b.started and ret.completed_at < b.ended
      and coalesce(i.at, o.counted_at) is not null
      and ret.completed_at >= coalesce(i.at, o.counted_at)
  )
  select count(*)::int, percentile_cont(0.5) within group (order by hours)
  into v_turn_n, v_turn_median
  from span;

  select count(*)::int into v_open
  from public.claims c
  where c.status in ('open', 'reviewing');

  select coalesce(jsonb_object_agg(issue, n), '{}'::jsonb) into v_by_issue
  from (
    select c.issue, count(*)::int as n
    from public.claims c
    where c.status in ('open', 'reviewing')
    group by c.issue
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'people', people) order by people desc, name), '[]'::jsonb)
  into v_stores
  from (
    select l.name, count(distinct s.user_id)::int as people
    from public.store_leads l
    join public.store_suggestions s on s.key = l.key
    where l.status in ('new', 'contacted')
    group by l.key, l.name
    having count(distinct s.user_id) >= 3
    order by count(distinct s.user_id) desc, l.name
    limit 12
  ) stores;

  select coalesce(jsonb_agg(jsonb_build_object('term', term, 'people', people) order by people desc, term), '[]'::jsonb)
  into v_products
  from (
    select s.term, count(distinct s.user_id)::int as people
    from private.shop_searches s
    where s.found = 0
      and s.day > (now() at time zone 'America/Los_Angeles')::date - 30
      and not exists (select 1 from public.partner_members m where m.user_id = s.user_id)
    group by s.term
    having count(distinct s.user_id) >= 3
    order by count(distinct s.user_id) desc, s.term
    limit 12
  ) products;

  with breaches as (
    select 'on_demand'::text as kind, od.reason, od.ref, od.minutes
    from (
      select
        case
          when j.state = 'offering' and j.search_started_at < now() - interval '3 minutes' then 'no_match'
          when j.state in ('accepted', 'en_route') and not exists (
            select 1 from public.driver_locations l
            where l.driver_id = j.driver_id and l.seen_at > now() - interval '3 minutes'
          ) then 'driver_quiet'
          when j.state = 'arrived' and j.arrived_at < now() - interval '15 minutes' then 'stuck_at_door'
          when j.state = 'picked_up' and j.updated_at < now() - interval '90 minutes' then 'not_at_washhq'
          when j.state = 'ready' and j.return_mode = 'on_demand' and j.return_search_at < now() - interval '20 minutes'
            and not exists (
              select 1 from public.job_offers o
              where o.job_id = j.id and o.leg = 'return' and o.state = 'accepted'
            ) then 'no_return_driver'
          when exists (
            select 1 from public.job_charges h
            where h.job_id = j.id and h.kind = 'hold' and h.status = 'held'
              and h.capture_before < now() + interval '48 hours'
          ) then 'hold_ending'
        end as reason,
        j.id::text as ref,
        floor(extract(epoch from now() - j.updated_at) / 60)::int as minutes
      from public.jobs j
      where j.mode = 'on_demand' and j.state not in ('delivered', 'canceled', 'expired')
    ) od
    where od.reason is not null
    union all
    select 'ops_alert', a.kind, a.id::text,
           floor(extract(epoch from now() - a.created_at) / 60)::int
    from public.ops_alerts a
    where a.status = 'open'
    union all
    select 'shop_confirm', 'confirm_overdue', o.id::text,
           floor(extract(epoch from now() - o.confirm_by) / 60)::int
    from public.shop_orders o
    where o.state = 'placed' and o.confirm_by is not null and o.confirm_by < now()
    union all
    select 'laundry_return', 'return_overdue', s.id::text,
           ((now() at time zone 'America/Los_Angeles')::date - s.service_date)
    from public.stops s
    where s.kind = 'laundry_return'
      and s.status in ('pending', 'enroute')
      and s.service_date < (now() at time zone 'America/Los_Angeles')::date
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', kind, 'reason', reason, 'ref', ref, 'minutes', minutes
         ) order by minutes desc, kind, ref), '[]'::jsonb)
  into v_sla
  from (select * from breaches order by minutes desc, kind, ref limit 50) top;

  return jsonb_build_object(
    'day', b.day,
    'laundry_orders', v_laundry,
    'retail_orders', v_retail,
    'on_time', jsonb_build_object(
      'timed', v_timed,
      'on_time', v_on_time,
      'pct', case when v_timed = 0 then null else round(100.0 * v_on_time / v_timed, 1) end
    ),
    'washhq_turnaround', jsonb_build_object(
      'orders', v_turn_n,
      'median_hours', case when v_turn_n = 0 then null else round(v_turn_median, 2) end
    ),
    'unmet_store_searches', v_stores,
    'unmet_product_searches', v_products,
    'open_problem_reports', jsonb_build_object('total', v_open, 'by_issue', v_by_issue),
    'sla_breaches', v_sla
  );
end;
$$;

create or replace function public.founder_ops_kpis(p_day date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform private.need_founder_ops();
  return private.founder_ops_kpis(p_day);
end;
$$;

create or replace function public.founder_ops_daily(p_days integer default 14)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
  v_out jsonb := '[]'::jsonb;
  d date;
  k jsonb;
begin
  perform private.need_founder_ops();
  if p_days is null or p_days not between 1 and 92 then
    raise exception 'Pick between 1 and 92 days' using errcode = '22023';
  end if;
  for d in
    select g::date from generate_series(v_today - (p_days - 1), v_today, interval '1 day') g
    order by 1 desc
  loop
    k := private.founder_ops_kpis(d);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'day', k -> 'day',
      'laundry_orders', k -> 'laundry_orders',
      'retail_orders', k -> 'retail_orders',
      'on_time', k -> 'on_time',
      'washhq_turnaround', k -> 'washhq_turnaround'
    ));
  end loop;
  return v_out;
end;
$$;

create or replace function private.write_founder_ops_digest(p_day date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_body jsonb;
  v_day date;
begin
  v_body := private.founder_ops_kpis(p_day);
  v_day := (v_body ->> 'day')::date;
  insert into private.founder_ops_digests (day, body, generated_at)
  values (v_day, v_body, now())
  on conflict (day) do update
    set body = excluded.body, generated_at = excluded.generated_at;
  return v_body || jsonb_build_object('generated_at', (select generated_at from private.founder_ops_digests where day = v_day), 'stored', true);
end;
$$;

create or replace function public.generate_founder_ops_digest(p_day date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.need_founder_ops();
  return private.write_founder_ops_digest(p_day);
end;
$$;

create or replace function public.founder_ops_digest(p_day date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_day date := coalesce(p_day, (now() at time zone 'America/Los_Angeles')::date);
  v_row private.founder_ops_digests;
begin
  perform private.need_founder_ops();
  select * into v_row from private.founder_ops_digests where day = v_day;
  if found then
    return v_row.body || jsonb_build_object('generated_at', v_row.generated_at, 'stored', true);
  end if;
  return private.founder_ops_kpis(v_day) || jsonb_build_object('stored', false);
end;
$$;

-- Cron calls this. It writes nothing while the flag or auto_digest is off.
create or replace function public.founder_ops_digest_tick()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := ((now() at time zone 'America/Los_Angeles')::date - 1);
begin
  if not private.founder_ops_auto() then
    return jsonb_build_object('written', false, 'enabled', public.founder_ops_enabled(), 'auto_digest', false);
  end if;
  perform private.write_founder_ops_digest(v_day);
  return jsonb_build_object('written', true, 'day', v_day, 'enabled', true, 'auto_digest', true);
end;
$$;

revoke all on function public.founder_ops_enabled() from public, anon;
revoke all on function public.founder_ops_kpis(date) from public, anon;
revoke all on function public.founder_ops_daily(integer) from public, anon;
revoke all on function public.generate_founder_ops_digest(date) from public, anon;
revoke all on function public.founder_ops_digest(date) from public, anon;
revoke all on function public.founder_ops_digest_tick() from public, anon, authenticated;
revoke all on function private.founder_ops_auto() from public, anon, authenticated;
revoke all on function private.need_founder_ops() from public, anon, authenticated;
revoke all on function private.founder_ops_bounds(date) from public, anon, authenticated;
revoke all on function private.founder_ops_kpis(date) from public, anon, authenticated;
revoke all on function private.write_founder_ops_digest(date) from public, anon, authenticated;

grant execute on function public.founder_ops_enabled() to authenticated, service_role;
grant execute on function public.founder_ops_kpis(date) to authenticated, service_role;
grant execute on function public.founder_ops_daily(integer) to authenticated, service_role;
grant execute on function public.generate_founder_ops_digest(date) to authenticated, service_role;
grant execute on function public.founder_ops_digest(date) to authenticated, service_role;
grant execute on function public.founder_ops_digest_tick() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'founder-ops-digest';
    -- 08:15 UTC is 00:15 Pacific in winter. The tick itself stays a no-op until auto_digest is on.
    perform cron.schedule('founder-ops-digest', '15 8 * * *', 'select public.founder_ops_digest_tick()');
  end if;
end;
$$;
