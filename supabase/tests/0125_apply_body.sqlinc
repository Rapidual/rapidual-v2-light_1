-- 0125: What a driver earns on a scheduled route, set by us without a release, and the Prop 22 guarantee worked out
-- from what really happened.
--
-- * Rates are rows with a start date. A new rate starts tomorrow at the soonest, so nobody's day changes under them.
-- * Pay goes in the same ledger as "Pick up now" trips and tips, so payouts, the pay screen, and Numbers all agree.
-- * Engaged time runs from when a driver accepts a stop to when it's done. For a pickup, that's when the bags are
--   scanned in at WashHQ. Stops held at the same time count once.
-- * Engaged miles come from the driver's phone during that time. Never less than the straight line between the stops.
-- * The guarantee: 120% of the minimum wage for engaged time, plus the state's rate for engaged miles, over 14 days.
--   Tips never count toward it. If pay came in under it, the difference is added.
-- Off: app_settings 'driver_pay'. Turning it on does nothing until rates are saved.

insert into public.app_settings (key, value) values ('driver_pay', '{"enabled": false, "testers": []}'::jsonb) on conflict (key) do nothing;

create table if not exists private.driver_pay_rules (
  id bigint generated always as identity primary key,
  effective_from date not null,
  laundry_stop_cents integer not null check (laundry_stop_cents between 0 and 10000),
  store_stop_cents integer not null check (store_stop_cents between 0 and 10000),
  bundled_store_cents integer not null check (bundled_store_cents between 0 and 10000),
  mile_cents integer not null check (mile_cents between 0 and 500),
  -- Only to pay above the law. Null uses the state or local minimum.
  min_wage_cents integer check (min_wage_cents between 1000 and 10000),
  made_by uuid,
  made_at timestamptz not null default now()
);
comment on table private.driver_pay_rules is 'Never edited. The newest row that has started is the rate. All of every tip goes to the driver, so there is no setting for it.';
create table if not exists private.driver_miles (driver_id uuid not null, minute timestamptz not null, miles double precision not null check (miles >= 0), primary key (driver_id, minute));
comment on table private.driver_miles is 'How far a phone moved in each minute of a shift. Distances only, never places.';
create table if not exists private.driver_anchor (driver_id uuid primary key, lat double precision not null, lng double precision not null, seen_at timestamptz not null);
create table if not exists private.driver_day_fixes (
  id bigint generated always as identity primary key, driver_id uuid not null, day date not null,
  miles numeric(7, 1) not null check (miles between 0 and 500), reason text not null check (length(btrim(reason)) between 3 and 300), made_by uuid, made_at timestamptz not null default now());
create index if not exists driver_day_fixes_day on private.driver_day_fixes (driver_id, day, id desc);
alter table private.driver_pay_rules enable row level security;
alter table private.driver_miles enable row level security;
alter table private.driver_anchor enable row level security;
alter table private.driver_day_fixes enable row level security;
revoke all on table private.driver_pay_rules, private.driver_miles, private.driver_anchor, private.driver_day_fixes from public, anon, authenticated;

alter table private.driver_ledger drop constraint if exists driver_ledger_kind_check;
alter table private.driver_ledger add constraint driver_ledger_kind_check check (kind in ('trip', 'tip', 'cancel_fee', 'laundry', 'store', 'bundle', 'miles', 'top_up'));
-- Like the ledger, a finished period outlives the account. This would have stopped a driver from deleting theirs.
alter table public.driver_prop22_periods drop constraint if exists driver_prop22_periods_driver_id_fkey;

create or replace function private.pay_rule(p_day date)
returns private.driver_pay_rules language sql stable security definer set search_path = public
as $$ select * from private.driver_pay_rules r where r.effective_from <= p_day order by r.effective_from desc, r.id desc limit 1 $$;
/* The minimum wage and mile rate that apply that day. The higher wage of the state's and Orange County's, and never under either. */
create or replace function private.floor_rates(p_day date, out wage_cents integer, out mile_cents integer)
language sql stable security definer set search_path = public
as $$
  with r as (select * from public.prop22_rate_schedules s where s.effective_from <= p_day and (s.effective_to is null or s.effective_to >= p_day) and s.jurisdiction in ('CA', 'orange_county'))
  select greatest((select max(r.min_wage_cents) from r), (private.pay_rule(p_day)).min_wage_cents),
    coalesce((select r.mile_cents from r where r.jurisdiction = 'CA' order by r.effective_from desc limit 1), (select max(r.mile_cents) from r));
$$;
/* Fourteen days, Monday to Sunday twice. The first one starts December 28, 2026. */
create or replace function private.pay_period_start(p_day date)
returns date language sql immutable set search_path = public
as $$ select date '2026-12-28' + 14 * floor((p_day - date '2026-12-28') / 14.0)::integer $$;

-- ── How far the phone moved ────────────────────────────────
create or replace function private.count_miles()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  a private.driver_anchor;
  d double precision;
begin
  if tg_op = 'DELETE' then delete from private.driver_anchor where driver_id = old.driver_id; return null; end if;
  if not private.switch_on('driver_pay', new.driver_id) or new.accuracy_m > 150 then return null; end if;
  select * into a from private.driver_anchor where driver_id = new.driver_id;
  -- A long silence says nothing about the road between. The stops cover it.
  if a.driver_id is null or new.seen_at - a.seen_at > interval '15 minutes' then
    insert into private.driver_anchor values (new.driver_id, new.lat, new.lng, new.seen_at)
      on conflict (driver_id) do update set lat = excluded.lat, lng = excluded.lng, seen_at = excluded.seen_at;
    return null;
  end if;
  d := private.flat_miles(a.lat, a.lng, new.lat, new.lng);
  -- Standing still, a phone still wanders a few steps.
  if d < 0.016 then update private.driver_anchor set seen_at = new.seen_at where driver_id = new.driver_id; return null; end if;
  update private.driver_anchor set lat = new.lat, lng = new.lng, seen_at = new.seen_at where driver_id = new.driver_id;
  -- Nobody drives 100 miles an hour. That's the phone finding itself again.
  if d / greatest(extract(epoch from new.seen_at - a.seen_at), 1) * 3600 > 100 then return null; end if;
  insert into private.driver_miles as m values (new.driver_id, date_trunc('minute', new.seen_at), d) on conflict (driver_id, minute) do update set miles = m.miles + excluded.miles;
  return null;
exception when others then
  -- Where the driver is matters more than how far they've gone.
  raise warning 'count_miles: % %', sqlstate, sqlerrm;
  return null;
end;
$$;
drop trigger if exists driver_locations_miles on public.driver_locations;
create trigger driver_locations_miles after insert or update or delete on public.driver_locations for each row execute function private.count_miles();

-- ── Engaged time and miles, by day ─────────────────────────
create or replace function private.engaged_days(p_driver uuid, p_from date, p_to date)
returns table (day date, minutes integer, miles numeric, phone_miles numeric, short boolean)
language sql stable security definer set search_path = public
as $$
  with s as (
    select t.id, t.service_date as d, t.status, t.kind, t.order_id, t.lat, t.lng, t.completed_at, coalesce(t.arrived_at, t.completed_at) as there,
      (t.service_date + 1)::timestamp at time zone 'America/Los_Angeles' as midnight,
      greatest(coalesce(least(t.accepted_at, (select min(f.answered_at) from public.job_offers f join public.jobs j on j.id = f.job_id where j.order_id = t.order_id and f.driver_id = p_driver and f.state = 'accepted'
        and t.kind = (case f.leg when 'pickup' then 'laundry_pickup' else 'laundry_return' end)::public.stop_kind)), t.departed_at, t.arrived_at), t.service_date::timestamp at time zone 'America/Los_Angeles') as began
    from public.stops t where t.assigned_driver_id = p_driver and t.service_date between p_from and p_to
  ), ends as (
    select s.*, case
      -- Still going. Only while they're online, and never past today.
      when s.status in ('pending', 'enroute') then case when exists (select 1 from public.driver_shifts h where h.driver_id = p_driver and h.ended_at is null) and now() < s.midnight then now() end
      when s.status = 'completed' and s.kind = 'laundry_pickup' then greatest(s.completed_at, least(
        (select max(e.created_at) from public.bag_events e join public.bags b on b.id = e.bag_id where b.order_id = s.order_id and e.to_status = 'at_washhq'),
        (select h.ended_at from public.driver_shifts h where h.driver_id = p_driver and h.started_at <= s.completed_at and (h.ended_at is null or h.ended_at >= s.completed_at) order by h.started_at desc limit 1), s.midnight))
      else s.completed_at end as ended
    from s
  ), spans as (
    select e.d, unnest(range_agg(tstzrange(e.began, e.ended))) as span from ends e where e.began is not null and e.ended > e.began group by e.d
  ), time as (
    select x.d, ceil(sum(extract(epoch from upper(x.span) - lower(x.span))) / 60)::integer as minutes,
      coalesce(sum((select sum(m.miles) from private.driver_miles m where m.driver_id = p_driver and m.minute >= date_trunc('minute', lower(x.span)) and m.minute < upper(x.span))), 0) as phone
    from spans x group by x.d
  ), hops as (
    select s.d, private.flat_miles(lag(s.lat) over w, lag(s.lng) over w, s.lat, s.lng) as hop from s where s.status in ('completed', 'exception') and s.lat is not null window w as (partition by s.d order by s.there, s.id)
  ), line as (select h.d, coalesce(sum(h.hop), 0) as straight from hops h group by h.d)
  select t.d, t.minutes, round(greatest(t.phone, coalesce(l.straight, 0), f.miles)::numeric, 3), round(t.phone::numeric, 3), f.miles is null and coalesce(l.straight, 0) >= 1 and t.phone < l.straight
  from time t left join line l on l.d = t.d
  left join lateral (select x.miles from private.driver_day_fixes x where x.driver_id = p_driver and x.day = t.d order by x.id desc limit 1) f on true
  order by t.d;
$$;

/* Each day's pay and its part of the guarantee. */
create or replace function private.pay_days(p_driver uuid, p_from date, p_to date)
returns table (day date, laundry_cents bigint, laundry_stops bigint, store_cents bigint, store_stops bigint, bundle_cents bigint, bundled bigint, trip_cents bigint, trips bigint, miles_cents bigint, tip_cents bigint, other_cents bigint,
  minutes integer, miles numeric, short boolean, online_minutes integer, floor_cents bigint)
language sql stable security definer set search_path = public
as $$
  with e as (select * from private.engaged_days(p_driver, p_from, p_to)),
  l as (select (x.earned_at at time zone 'America/Los_Angeles')::date as d, x.kind, x.amount_cents as c from private.driver_ledger x
    where x.driver_id = p_driver and x.earned_at >= p_from::timestamp at time zone 'America/Los_Angeles' and x.earned_at < (p_to + 1)::timestamp at time zone 'America/Los_Angeles'),
  h as (select (x.started_at at time zone 'America/Los_Angeles')::date as d, sum(extract(epoch from coalesce(x.ended_at, now()) - x.started_at)) / 60 as m from public.driver_shifts x
    where x.driver_id = p_driver and (x.started_at at time zone 'America/Los_Angeles')::date between p_from and p_to group by 1),
  days as (select e.day as d from e union select l.d from l where l.kind <> 'top_up')
  select days.d,
    coalesce(sum(l.c) filter (where l.kind = 'laundry'), 0), count(*) filter (where l.kind = 'laundry'),
    coalesce(sum(l.c) filter (where l.kind = 'store'), 0), count(*) filter (where l.kind = 'store'),
    coalesce(sum(l.c) filter (where l.kind = 'bundle'), 0), count(*) filter (where l.kind = 'bundle'),
    coalesce(sum(l.c) filter (where l.kind = 'trip'), 0), count(*) filter (where l.kind = 'trip'),
    -- Miles are written down when the day ends. Until then, this is what they come to so far.
    greatest(coalesce(sum(l.c) filter (where l.kind = 'miles'), 0), round(coalesce((private.pay_rule(days.d)).mile_cents, 0) * coalesce(max(e.miles), 0))::bigint),
    coalesce(sum(l.c) filter (where l.kind = 'tip'), 0), coalesce(sum(l.c) filter (where l.kind = 'cancel_fee'), 0),
    coalesce(max(e.minutes), 0), coalesce(max(e.miles), 0), coalesce(bool_or(e.short), false), coalesce(round(max(h.m)), 0)::integer,
    (select round(1.2 * r.wage_cents * coalesce(max(e.minutes), 0) / 60.0) + round(r.mile_cents * coalesce(max(e.miles), 0)) from private.floor_rates(days.d) r)::bigint
  from days left join e on e.day = days.d left join l on l.d = days.d left join h on h.d = days.d group by days.d order by days.d;
$$;

-- ── Writing it down ────────────────────────────────────────
create or replace function private.post_route_pay(p_driver uuid default null)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_today date := private.oc_now()::date;
  v_since date := (select min(r.effective_from) from private.driver_pay_rules r);
  r record; q record;
  v_due bigint; v_posted bigint; v_n integer; v_start date;
begin
  if v_since is null then return; end if;
  -- A finished stop, or one where nobody was home. A "Pick up now" stop already paid through its offer.
  insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at)
  select x.driver, x.kind, x.cents, 'stop:' || x.id, x.at from (
    select s.id, s.assigned_driver_id as driver, s.completed_at as at,
      case when s.order_id is not null then 'laundry' when o.laundry_order_id is null then 'store' else 'bundle' end as kind,
      case when s.order_id is not null then rule.laundry_stop_cents when o.laundry_order_id is null then rule.store_stop_cents
        -- Riding along: paid for the store. The door is the laundry's stop already.
        when s.kind = 'retail_store_pickup' then rule.bundled_store_cents else 0 end as cents
    from public.stops s left join public.shop_orders o on o.id = s.shop_order_id cross join lateral private.pay_rule(s.service_date) rule
    where s.service_date >= greatest(v_since, v_today - 45) and s.completed_at is not null and (s.status = 'completed' or (s.status = 'exception' and s.exception = 'no_show'))
      and s.assigned_driver_id is not null and (p_driver is null or s.assigned_driver_id = p_driver) and private.switch_on('driver_pay', s.assigned_driver_id)
      and not exists (select 1 from public.job_offers f join public.jobs j on j.id = f.job_id where j.order_id = s.order_id and f.driver_id = s.assigned_driver_id and f.state = 'accepted' and f.pay_cents > 0
        and s.kind = (case f.leg when 'pickup' then 'laundry_pickup' else 'laundry_return' end)::public.stop_kind)) x
  where x.cents > 0 on conflict (source) do nothing;

  for r in select distinct s.assigned_driver_id as id from public.stops s where s.service_date between greatest(v_since, v_today - 45) and v_today - 1 and s.assigned_driver_id is not null
      and (p_driver is null or s.assigned_driver_id = p_driver) and private.switch_on('driver_pay', s.assigned_driver_id) loop
    -- Miles, once the day is over. If the number goes up later, the difference is another row.
    for q in select e.day, round((private.pay_rule(e.day)).mile_cents * e.miles)::bigint as due from private.engaged_days(r.id, greatest(v_since, v_today - 45), v_today - 1) e loop
      select coalesce(sum(l.amount_cents), 0), count(*) into v_posted, v_n from private.driver_ledger l where l.driver_id = r.id and l.kind = 'miles' and l.source like 'miles:' || r.id || ':' || q.day || ':%';
      if q.due > v_posted then
        insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at)
        values (r.id, 'miles', q.due - v_posted, 'miles:' || r.id || ':' || q.day || ':' || v_n + 1, (q.day + 1)::timestamp at time zone 'America/Los_Angeles' - interval '1 second') on conflict (source) do nothing;
      end if;
    end loop;
    -- The guarantee, once its 14 days are over.
    v_start := private.pay_period_start(greatest(v_since, v_today - 45));
    while v_start + 14 <= v_today loop
      select coalesce(sum(d.floor_cents), 0) as floor, coalesce(sum(d.laundry_cents + d.store_cents + d.bundle_cents + d.trip_cents + d.miles_cents), 0) as earned, coalesce(sum(d.tip_cents), 0) as tips,
        coalesce(sum(d.minutes), 0)::integer as minutes, coalesce(sum(d.miles), 0) as miles into q from private.pay_days(r.id, greatest(v_start, v_since), v_start + 13) d;
      if q.minutes > 0 then
        select coalesce(sum(l.amount_cents), 0), count(*) into v_posted, v_n from private.driver_ledger l where l.driver_id = r.id and l.kind = 'top_up' and l.source like 'top_up:' || r.id || ':' || v_start || ':%';
        v_due := greatest(q.floor - q.earned, 0);
        if v_due > v_posted then
          insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at)
          values (r.id, 'top_up', v_due - v_posted, 'top_up:' || r.id || ':' || v_start || ':' || v_n + 1, (v_start + 14)::timestamp at time zone 'America/Los_Angeles' - interval '1 second') on conflict (source) do nothing;
        end if;
        insert into public.driver_prop22_periods as p (driver_id, period_start, period_end, engaged_minutes, engaged_miles, base_earnings_cents, tips_cents, floor_cents, top_up_cents, finalized_at)
        values (r.id, v_start, v_start + 13, q.minutes, q.miles, q.earned, q.tips, q.floor, greatest(v_due, v_posted), now())
        on conflict (driver_id, period_start) do update set engaged_minutes = excluded.engaged_minutes, engaged_miles = excluded.engaged_miles, base_earnings_cents = excluded.base_earnings_cents, tips_cents = excluded.tips_cents,
          floor_cents = excluded.floor_cents, top_up_cents = excluded.top_up_cents
        where (p.engaged_minutes, p.engaged_miles, p.base_earnings_cents, p.tips_cents, p.floor_cents, p.top_up_cents) is distinct from (excluded.engaged_minutes, excluded.engaged_miles, excluded.base_earnings_cents, excluded.tips_cents, excluded.floor_cents, excluded.top_up_cents);
      end if;
      v_start := v_start + 14;
    end loop;
  end loop;
end;
$$;
-- Everything that already writes down trips and tips now writes this too: the pay screen, the morning payout, and Numbers.
do $$
declare
  v_src text := pg_get_functiondef('private.post_earnings(uuid)'::regprocedure);
begin
  if position('post_route_pay' in v_src) = 0 then
    if v_src !~ 'on conflict \(source\) do nothing;\s*\$function\$' then raise exception 'post_earnings is not the version this migration knows'; end if;
    execute regexp_replace(v_src, '(on conflict \(source\) do nothing;)\s*(\$function\$\s*)$', E'\\1\n  select private.post_route_pay(p_driver);\n\\2');
  end if;
end;
$$;

-- ── For the driver ─────────────────────────────────────────
create or replace function public.driver_pay()
returns boolean language sql stable security definer set search_path = public
as $$ select private.switch_on('driver_pay', auth.uid()) and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_driver) $$;
create or replace function private.period_pay(p_driver uuid, p_start date)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('start', p_start, 'end', p_start + 13, 'closed', p_start + 14 <= private.oc_now()::date, 'minutes', coalesce(sum(d.minutes), 0), 'miles', coalesce(sum(d.miles), 0),
    'floor_cents', coalesce(sum(d.floor_cents), 0), 'earned_cents', coalesce(sum(d.laundry_cents + d.store_cents + d.bundle_cents + d.trip_cents + d.miles_cents), 0), 'tip_cents', coalesce(sum(d.tip_cents), 0),
    'top_up_cents', greatest(coalesce(sum(d.floor_cents - d.laundry_cents - d.store_cents - d.bundle_cents - d.trip_cents - d.miles_cents), 0),
      (select coalesce(sum(l.amount_cents), 0) from private.driver_ledger l where l.driver_id = p_driver and l.kind = 'top_up' and l.source like 'top_up:' || p_driver || ':' || p_start || ':%'), 0))
  from private.pay_days(p_driver, greatest(p_start, (select min(r.effective_from) from private.driver_pay_rules r)), p_start + 13) d;
$$;
create or replace function public.my_earnings(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_rule private.driver_pay_rules := private.pay_rule(private.oc_now()::date);
begin
  if not public.driver_pay() then raise exception 'This isn''t open yet.' using errcode = '42501', hint = 'said'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'Choose up to two months' using errcode = '22023'; end if;
  perform private.post_earnings(v_me);
  return jsonb_build_object('days', coalesce((select jsonb_agg(to_jsonb(d) order by d.day desc) from private.pay_days(v_me, p_from, p_to) d), '[]'), 'period', private.period_pay(v_me, private.pay_period_start(least(p_to, private.oc_now()::date))),
    'top_ups_cents', (select coalesce(sum(l.amount_cents), 0) from private.driver_ledger l where l.driver_id = v_me and l.kind = 'top_up' and (l.earned_at at time zone 'America/Los_Angeles')::date between p_from and p_to),
    'rates', case when v_rule.id is not null then jsonb_build_object('laundry_stop_cents', v_rule.laundry_stop_cents, 'store_stop_cents', v_rule.store_stop_cents, 'bundled_store_cents', v_rule.bundled_store_cents, 'mile_cents', v_rule.mile_cents) end);
end;
$$;

-- ── For Ops ────────────────────────────────────────────────
create or replace function public.save_pay_rates(p_from date, p_rates jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_today date := private.oc_now()::date;
  v_law integer;
  v_wage integer := (p_rates ->> 'min_wage_cents')::integer;
begin
  if not public.is_admin() then raise exception 'Only an admin can set pay' using errcode = '42501'; end if;
  if p_from is null or p_from > v_today + 90 then raise exception 'Choose a start date in the next 90 days.' using errcode = '22023', hint = 'said'; end if;
  if p_from <= v_today and exists (select 1 from private.driver_pay_rules) then raise exception 'New rates start tomorrow at the soonest, so nobody''s day changes under them.' using errcode = '22023', hint = 'said'; end if;
  if p_from < v_today then raise exception 'Rates can''t start in the past.' using errcode = '22023', hint = 'said'; end if;
  if exists (select 1 from jsonb_each_text(p_rates) x where x.key in ('laundry_stop_cents', 'store_stop_cents', 'bundled_store_cents', 'mile_cents') and x.value !~ '^\d{1,5}$')
     or not p_rates ?& array['laundry_stop_cents', 'store_stop_cents', 'bundled_store_cents', 'mile_cents'] then raise exception 'Fill in every rate.' using errcode = '22023', hint = 'said'; end if;
  if (p_rates ->> 'mile_cents')::integer > 500 or (p_rates ->> 'laundry_stop_cents')::integer > 10000 or (p_rates ->> 'store_stop_cents')::integer > 10000 or (p_rates ->> 'bundled_store_cents')::integer > 10000 then
    raise exception 'That''s more than we allow: $100 a stop, and $5 a mile.' using errcode = '22023', hint = 'said'; end if;
  select max(s.min_wage_cents) into v_law from public.prop22_rate_schedules s where s.effective_from <= p_from and (s.effective_to is null or s.effective_to >= p_from) and s.jurisdiction in ('CA', 'orange_county');
  if v_wage < v_law then raise exception 'The minimum wage that day is $%. It can''t be lower.', to_char(v_law / 100.0, 'FM990.00') using errcode = '22023', hint = 'said'; end if;
  insert into private.driver_pay_rules (effective_from, laundry_stop_cents, store_stop_cents, bundled_store_cents, mile_cents, min_wage_cents, made_by)
  values (p_from, (p_rates ->> 'laundry_stop_cents')::integer, (p_rates ->> 'store_stop_cents')::integer, (p_rates ->> 'bundled_store_cents')::integer, (p_rates ->> 'mile_cents')::integer, v_wage, auth.uid());
end;
$$;
/* Rates, and each driver's 14 days. */
create or replace function public.driver_pay_board(p_start date default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_today date := private.oc_now()::date;
  v_start date := private.pay_period_start(coalesce(p_start, v_today));
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  perform private.post_earnings();
  return jsonb_build_object('enabled', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'driver_pay'), false), 'today', v_today,
    'rates', (select to_jsonb(r) - 'made_by' from private.pay_rule(v_today) r where r.id is not null),
    'next', (select to_jsonb(r) - 'made_by' from private.driver_pay_rules r where r.effective_from > v_today order by r.effective_from, r.id desc limit 1),
    'law', (select to_jsonb(f) from private.floor_rates(v_today) f),
    'bundled', (select count(distinct s.shop_order_id) from public.stops s join public.shop_orders o on o.id = s.shop_order_id where o.laundry_order_id is not null and s.kind = 'retail_dropoff' and s.status = 'completed'),
    'start', v_start, 'first', private.pay_period_start(coalesce((select min(r.effective_from) from private.driver_pay_rules r), v_today)),
    'drivers', coalesce((select jsonb_agg(private.period_pay(x.id, v_start) || jsonb_build_object('driver_id', x.id, 'name', coalesce(p.full_name, 'Former driver'), 'on', private.switch_on('driver_pay', x.id),
        'days', (select coalesce(jsonb_agg(to_jsonb(d) order by d.day desc), '[]') from private.pay_days(x.id, v_start, v_start + 13) d)) order by p.full_name)
      from (select distinct s.assigned_driver_id as id from public.stops s where s.service_date between v_start and v_start + 13 and s.assigned_driver_id is not null and s.status in ('completed', 'exception')
        union select l.driver_id from private.driver_ledger l where l.earned_at >= v_start::timestamp at time zone 'America/Los_Angeles' and l.earned_at < (v_start + 14)::timestamp at time zone 'America/Los_Angeles') x left join public.profiles p on p.id = x.id), '[]'));
end;
$$;
/* When a phone missed the drive. Only ever up from what was measured, with a reason, and every change kept. */
create or replace function public.fix_driver_miles(p_driver uuid, p_day date, p_miles numeric, p_reason text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_now numeric;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 or length(p_reason) > 300 then raise exception 'Say where the number came from.' using errcode = '22023', hint = 'said'; end if;
  select e.miles into v_now from private.engaged_days(p_driver, p_day, p_day) e;
  if v_now is null then raise exception 'They had no route that day.' using errcode = '22023', hint = 'said'; end if;
  if p_day < private.oc_now()::date - 44 then raise exception 'That day is closed.' using errcode = '22023', hint = 'said'; end if;
  if p_miles is null or p_miles <= v_now or p_miles > 500 then raise exception 'It has to be more than the % miles we have.', v_now using errcode = '22023', hint = 'said'; end if;
  insert into private.driver_day_fixes (driver_id, day, miles, reason, made_by) values (p_driver, p_day, p_miles, btrim(p_reason), auth.uid());
  perform private.post_earnings(p_driver);
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.pay_rule(date)', 'private.floor_rates(date)', 'private.pay_period_start(date)', 'private.count_miles()', 'private.engaged_days(uuid, date, date)', 'private.pay_days(uuid, date, date)', 'private.post_route_pay(uuid)',
    'private.period_pay(uuid, date)', 'public.driver_pay()', 'public.my_earnings(date, date)', 'public.save_pay_rates(date, jsonb)', 'public.driver_pay_board(date)', 'public.fix_driver_miles(uuid, date, numeric, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['driver_pay()', 'my_earnings(date, date)', 'save_pay_rates(date, jsonb)', 'driver_pay_board(date)', 'fix_driver_miles(uuid, date, numeric, text)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
