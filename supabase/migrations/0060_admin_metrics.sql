-- Numbers for the admin app, and the on-demand switches. docs/metrics.md defines every number.
-- They're worked out from orders, stops, and jobs each time. Nothing is stored or estimated.

/* The business over the last p_days days, today included, in Pacific time. */
create or replace function public.business_metrics(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_from date := (now() at time zone 'America/Los_Angeles')::date - (p_days - 1);
  v_start timestamptz := v_from::timestamp at time zone 'America/Los_Angeles';
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 366 then
    raise exception 'Pick between 1 and 366 days' using errcode = '22023';
  end if;
  return (
    with counted as (
      select o.*, coalesce((select sum(c.captured_cents) from public.jobs j join public.job_charges c on c.job_id = j.id where j.order_id = o.id), 0) as taken
      from public.orders o where o.counted_at >= v_start
    ),
    firsts as (select o.user_id, min(o.created_at) as at, count(*) as n from public.orders o where o.user_id is not null group by 1),
    back as (
      select (s.completed_at at time zone 'America/Los_Angeles')::date <= s.service_date as kept
      from public.stops s where s.kind = 'laundry_return' and s.status = 'completed' and s.completed_at >= v_start and s.service_date is not null
    ),
    od as (select j.* from public.jobs j where j.mode = 'on_demand' and j.hold_confirmed_at >= v_start),
    matched as (
      select extract(epoch from (select min(e.at) from public.job_events e where e.job_id = od.id and e.to_state = 'accepted') - od.hold_confirmed_at) as secs from od
    ),
    offers as (select o.state, o.on_route, o.pay_cents from public.job_offers o where o.created_at >= v_start and o.state <> 'open')
    select jsonb_build_object(
      'from', v_from,
      'pickups', (select count(*) from public.stops s where s.kind = 'laundry_pickup' and s.status = 'completed' and s.completed_at >= v_start),
      'orders_counted', (select count(*) from counted),
      'bags', (select coalesce(sum(bag_count), 0) from counted),
      'charged_cents', (select coalesce(sum(amount_cents) filter (where paid), 0) from counted),
      'tips_cents', (select coalesce(sum(o.tip_cents), 0) from public.orders o where o.tip_status = 'charged' and o.tip_charged_at >= v_start),
      -- Owed now, however old. An old debt is still a debt.
      'owed_cents', (select coalesce(sum(o.amount_cents - coalesce((select sum(c.captured_cents) from public.jobs j join public.job_charges c on c.job_id = j.id where j.order_id = o.id), 0)), 0)
        from public.orders o where o.counted_at is not null and o.paid is not true and o.amount_cents is not null),
      'counts_changed', (select count(*) from counted where estimated_bag_count is not null and bag_count <> estimated_bag_count),
      'returns', (select count(*) from back),
      'returns_kept', (select count(*) from back where kept),
      'new_customers', (select count(*) from firsts where at >= v_start),
      'customers', (select count(distinct o.user_id) from public.orders o where o.created_at >= v_start and o.user_id is not null),
      'repeat_customers', (select count(distinct o.user_id) from public.orders o join firsts f on f.user_id = o.user_id where o.created_at >= v_start and f.n > 1),
      'ratings', (select count(*) from public.ratings r where r.created_at >= v_start),
      'rating', (select round(avg((r.driver + r.timeliness + r.quality) / 3.0), 2) from public.ratings r where r.created_at >= v_start),
      'on_demand', jsonb_build_object(
        'requests', (select count(*) from od),
        'matched', (select count(*) from matched where secs is not null),
        'nobody', (select count(*) from od where exists (select 1 from public.job_events e where e.job_id = od.id and e.to_state = 'no_driver')),
        'canceled', (select count(*) from od where state = 'canceled'),
        'match_seconds', (select round(percentile_cont(0.5) within group (order by secs)) from matched where secs is not null),
        'match_seconds_slow', (select round(percentile_cont(0.9) within group (order by secs)) from matched where secs is not null),
        'offers', (select count(*) from offers),
        'offers_accepted', (select count(*) from offers where state in ('accepted', 'dropped')),
        'on_route', (select count(*) from offers where state = 'accepted' and on_route),
        'driver_pay_cents', (select coalesce(sum(pay_cents) filter (where state = 'accepted'), 0) from offers)
      )
    )
  );
end;
$$;

/* What's happening right now. "late" is a reason to look, in the order they'd matter. */
create or replace function public.on_demand_board()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb := (select value from public.app_settings where key = 'on_demand');
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'driver_offers', coalesce(v ->> 'driver_offers', 'off'),
    'customers', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'No name')) order by p.full_name), '[]') from public.profiles p where v -> 'testers' ? p.id::text),
    'drivers', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'No name')) order by p.full_name), '[]') from public.profiles p where v -> 'offer_drivers' ? p.id::text),
    'online', (select count(*) from public.driver_locations l where l.seen_at > now() - interval '90 seconds'),
    'jobs', (
      select coalesce(jsonb_agg(to_jsonb(x) order by (x.late is null), x.minutes desc), '[]') from (
        select j.id, j.state, j.order_id, j.bags, z.city,
          split_part(btrim(coalesce(c.full_name, 'Customer')), ' ', 1) as customer, nullif(split_part(btrim(coalesce(d.full_name, '')), ' ', 1), '') as driver,
          floor(extract(epoch from now() - j.updated_at) / 60)::integer as minutes,
          case
            when j.state = 'offering' and j.search_started_at < now() - interval '3 minutes' then 'no_match'
            when j.state in ('accepted', 'en_route') and not exists (select 1 from public.driver_locations l where l.driver_id = j.driver_id and l.seen_at > now() - interval '3 minutes') then 'driver_quiet'
            when j.state = 'arrived' and j.arrived_at < now() - interval '15 minutes' then 'stuck_at_door'
            when j.state = 'picked_up' and j.updated_at < now() - interval '90 minutes' then 'not_at_washhq'
            when j.state = 'ready' and j.return_mode = 'on_demand' and j.return_search_at < now() - interval '20 minutes'
              and not exists (select 1 from public.job_offers o where o.job_id = j.id and o.leg = 'return' and o.state = 'accepted') then 'no_return_driver'
            when exists (select 1 from public.job_charges h where h.job_id = j.id and h.kind = 'hold' and h.status = 'held' and h.capture_before < now() + interval '48 hours') then 'hold_ending'
          end as late,
          private.job_move_allowed(j.state, 'canceled', j.mode) as can_cancel
        from public.jobs j left join public.profiles c on c.id = j.user_id left join public.profiles d on d.id = j.driver_id left join public.service_area_zips z on z.zip = j.zip
        where j.mode = 'on_demand' and j.state not in ('delivered', 'canceled', 'expired')
        limit 100
      ) x
    )
  );
end;
$$;

/*
 * The switches. Offering trips to every driver isn't one of them: that waits for a
 * lawyer's answer on how drivers are classified, so it can't be done with a tap.
 */
create or replace function public.set_on_demand(p_enabled boolean, p_test_drivers boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if p_enabled is null or p_test_drivers is null then
    raise exception 'Say on or off' using errcode = '22023';
  end if;
  update public.app_settings set value = value || jsonb_build_object('enabled', p_enabled,
    'driver_offers', case when not p_test_drivers then 'off' when value ->> 'driver_offers' = 'live' then 'live' else 'test' end), updated_at = now()
  where key = 'on_demand';
end;
$$;

/* Lets one account try it, as a customer or as a driver who gets test offers. By email, so nobody copies ids around. */
create or replace function public.set_on_demand_tester(p_email text, p_as text, p_on boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_name text;
  v_driver boolean;
  v_key text := case p_as when 'customer' then 'testers' when 'driver' then 'offer_drivers' end;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if v_key is null or p_on is null then
    raise exception 'Pick customer or driver' using errcode = '22023';
  end if;
  select u.id, coalesce(nullif(btrim(p.full_name), ''), 'No name'), p.is_driver into v_id, v_name, v_driver
  from auth.users u join public.profiles p on p.id = u.id where lower(u.email) = lower(btrim(p_email)) or u.id::text = btrim(p_email);
  if v_id is null then
    raise exception 'No account uses that email' using errcode = 'P0001';
  end if;
  if p_on and p_as = 'driver' and not v_driver then
    raise exception '% isn''t an approved driver yet', v_name using errcode = 'P0001';
  end if;
  update public.app_settings set value = jsonb_set(value, array[v_key], (coalesce(value -> v_key, '[]') - v_id::text) || case when p_on then jsonb_build_array(v_id) else '[]' end), updated_at = now()
  where key = 'on_demand';
  return v_name;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['business_metrics(integer)', 'on_demand_board()', 'set_on_demand(boolean, boolean)', 'set_on_demand_tester(text, text, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
