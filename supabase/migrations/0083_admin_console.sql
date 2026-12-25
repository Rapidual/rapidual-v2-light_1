-- The admin console: today on a map, each day's numbers, every laundry order with its
-- refunds, and the drivers. Every read and write here checks is_admin() itself.
--
-- Off (admin_console.enabled) until someone turns it on. The switch hides the screens and
-- stops new refunds and pauses. Resuming a driver and finishing a refund always work.
-- Uses the routing engine's plan and arrival times when they exist. Safe to run again.

insert into public.app_settings (key, value) values ('admin_console', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function private.need_admin(p_switch boolean default false)
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if p_switch and coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'admin_console'), false) is not true then
    raise exception 'The admin console is off' using errcode = 'P0001', hint = 'off';
  end if;
end;
$$;
revoke all on function private.need_admin(boolean) from public, anon, authenticated;

create or replace function public.admin_console()
returns boolean
language sql stable security definer set search_path = public
as $$ select public.is_admin() and coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'admin_console'), false) $$;
revoke all on function public.admin_console() from public, anon;
grant execute on function public.admin_console() to authenticated;

-- ── On time ──
-- A scheduled pickup is on time inside the window the customer picked. A return is on time
-- on the day it was due. Anything else had no promise, so it isn't counted either way.
create or replace function private.pickup_window_end(p_at timestamptz)
returns timestamptz
language sql stable security definer set search_path = public
as $$
  select ((p_at at time zone 'America/Los_Angeles')::date + (w ->> 'end')::time) at time zone 'America/Los_Angeles'
  from public.app_settings s, jsonb_array_elements(s.value -> 'windows') w
  where s.key = 'pickup_windows'
    and (p_at at time zone 'America/Los_Angeles')::time >= (w ->> 'start')::time
    and (p_at at time zone 'America/Los_Angeles')::time < (w ->> 'end')::time
  limit 1
$$;
create or replace function private.stop_on_time(s public.stops)
returns boolean
language sql stable security definer set search_path = public
as $$
  select case
    when s.status <> 'completed' then null
    when s.kind = 'laundry_pickup' then (
      -- When they got there, if anyone recorded it. Finishing is later than that, never earlier.
      select coalesce((to_jsonb(s) ->> 'arrived_at')::timestamptz, s.completed_at) <= private.pickup_window_end(o.scheduled_for)
      from public.orders o where o.id = s.order_id and not exists (select 1 from public.jobs j where j.order_id = o.id and j.mode = 'on_demand'))
    when s.kind = 'laundry_return' then (s.completed_at at time zone 'America/Los_Angeles')::date <= s.service_date
  end
$$;
revoke all on function private.pickup_window_end(timestamptz), private.stop_on_time(public.stops) from public, anon, authenticated;

-- ── Today, on a map ──
create or replace function public.admin_live_board(p_date date default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_day date := coalesce(p_date, (now() at time zone 'America/Los_Angeles')::date);
  v_start timestamptz := v_day::timestamp at time zone 'America/Los_Angeles';
  v_plans jsonb := '{}';
  v_etas jsonb := '{}';
begin
  perform private.need_admin();
  if to_regclass('public.route_plans') is not null and to_regclass('public.route_plan_stops') is not null then
    -- Only what's left. The engine plans again as the day goes, and its own total then leaves out the miles already driven.
    execute $q$ select coalesce(jsonb_object_agg(x.driver_id, x.meters), '{}') from (
        select p.driver_id, sum(r.leg_meters) filter (where r.kind = 'depot_unload' or s.status in ('pending', 'enroute')) as meters
        from public.route_plans p join public.route_plan_stops r on r.plan_id = p.id left join public.stops s on s.id = r.stop_id
        where p.service_date = $1 group by p.driver_id having bool_or(s.status in ('pending', 'enroute'))) x $q$ into v_plans using v_day;
    execute 'select coalesce(jsonb_object_agg(s.stop_id, jsonb_build_object(''eta'', s.eta_min + coalesce(s.wait_min, 0), ''seq'', s.seq)), ''{}'') from public.route_plan_stops s join public.route_plans p on p.id = s.plan_id where p.service_date = $1 and s.stop_id is not null' into v_etas using v_day;
  end if;
  return (
    with mine as (
      select s.*, private.stop_on_time(s) as ok from public.stops s where s.service_date = v_day and s.assigned_driver_id is not null
    ),
    shifts as (
      select d.driver_id, bool_or(d.ended_at is null) as online, min(d.started_at) as since,
        round(sum(extract(epoch from least(coalesce(d.ended_at, now()), v_start + interval '1 day') - greatest(d.started_at, v_start))) / 60)::int as minutes
      from public.driver_shifts d
      where d.started_at < v_start + interval '1 day' and coalesce(d.ended_at, now()) > v_start
      group by d.driver_id
    ),
    people as (select assigned_driver_id as id from mine union select driver_id from shifts)
    select jsonb_build_object(
      'date', v_day,
      'washhq', (select jsonb_build_object('lat', d.lat, 'lng', d.lng, 'placeholder', d.is_placeholder) from public.depots d where d.id = 'washhq'),
      'unassigned', (select count(*) from public.stops s where s.service_date = v_day and s.assigned_driver_id is null and s.status in ('pending', 'enroute')),
      'drivers', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', coalesce(nullif(btrim(f.full_name), ''), 'No name'), 'phone', f.phone,
        'online', coalesce(h.online, false), 'since', h.since, 'minutes', coalesce(h.minutes, 0),
        -- A position from ten minutes ago isn't where they are.
        'at', (select jsonb_build_object('lat', l.lat, 'lng', l.lng, 'seen_at', l.seen_at) from public.driver_locations l where l.driver_id = p.id and l.seen_at > now() - interval '10 minutes' and coalesce(h.online, false)),
        'meters_left', (v_plans ->> p.id::text)::int,
        'done', (select count(*) from mine m where m.assigned_driver_id = p.id and m.status = 'completed'),
        'problems', (select count(*) from mine m where m.assigned_driver_id = p.id and m.status = 'exception'),
        'timed', (select count(*) from mine m where m.assigned_driver_id = p.id and m.ok is not null),
        'on_time', (select count(*) from mine m where m.assigned_driver_id = p.id and m.ok),
        'stops', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'status', m.status, 'name', m.customer_name, 'address', m.address_line, 'lat', m.lat, 'lng', m.lng,
            'eta_min', (v_etas -> m.id::text ->> 'eta')::numeric, 'done_at', m.completed_at, 'on_time', m.ok, 'accepted', m.accepted_at is not null)
            order by (m.status in ('pending', 'enroute')), m.completed_at, (v_etas -> m.id::text ->> 'seq')::int nulls last, m.seq), '[]') from mine m where m.assigned_driver_id = p.id)
      ) order by coalesce(h.online, false) desc, f.full_name, p.id) from people p join public.profiles f on f.id = p.id left join shifts h on h.driver_id = p.id), '[]')
    )
  );
end;
$$;

-- ── Each day ──
create or replace function public.admin_daily(p_days integer default 14)
returns table (day date, booked integer, new_customers integer, pickups integer, returns integer, store_drops integer, problems integer,
  bags integer, charged_cents bigint, refunded_cents bigint, timed integer, on_time integer, shift_minutes integer, reports integer)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  perform private.need_admin();
  if p_days is null or p_days not between 1 and 92 then
    raise exception 'Pick between 1 and 92 days' using errcode = '22023';
  end if;
  return query
  with days as (select d::date as day, d::timestamp at time zone 'America/Los_Angeles' as a, (d + interval '1 day')::timestamp at time zone 'America/Los_Angeles' as b
    from generate_series(v_today - (p_days - 1), v_today, interval '1 day') d),
  work as (select s.kind, s.status, s.completed_at, private.stop_on_time(s) as ok from public.stops s where s.completed_at >= (select min(a) from days)),
  firsts as (select o.user_id, min(o.created_at) as at from public.orders o where o.user_id is not null group by 1)
  select days.day,
    (select count(*)::int from public.orders o where o.created_at >= a and o.created_at < b),
    (select count(*)::int from firsts f where f.at >= a and f.at < b),
    (select count(*)::int from work w where w.kind = 'laundry_pickup' and w.status = 'completed' and w.completed_at >= a and w.completed_at < b),
    (select count(*)::int from work w where w.kind = 'laundry_return' and w.status = 'completed' and w.completed_at >= a and w.completed_at < b),
    (select count(*)::int from work w where w.kind = 'retail_dropoff' and w.status = 'completed' and w.completed_at >= a and w.completed_at < b),
    (select count(*)::int from work w where w.status = 'exception' and w.completed_at >= a and w.completed_at < b),
    (select coalesce(sum(o.bag_count), 0)::int from public.orders o where o.counted_at >= a and o.counted_at < b),
    (select coalesce(sum(o.amount_cents) filter (where o.paid), 0)::bigint from public.orders o where o.counted_at >= a and o.counted_at < b),
    (select coalesce(sum(r.amount_cents), 0)::bigint from private.order_refunds r where r.status in ('pending', 'succeeded') and r.created_at >= a and r.created_at < b),
    (select count(*)::int from work w where w.ok is not null and w.completed_at >= a and w.completed_at < b),
    (select count(*)::int from work w where w.ok and w.completed_at >= a and w.completed_at < b),
    (select coalesce(round(sum(extract(epoch from least(coalesce(s.ended_at, now()), b) - greatest(s.started_at, a))) / 60), 0)::int from public.driver_shifts s where s.started_at < b and coalesce(s.ended_at, now()) > a),
    (select count(*)::int from public.claims c where c.created_at >= a and c.created_at < b)
  from days order by days.day desc;
end;
$$;

-- ── Orders and refunds ──
-- A refund for any reason, beside the ones for a wrong bag count. Same table, same Stripe key
-- rules, and the webhook already records both.
alter table private.order_refunds add column if not exists reason text not null default 'bag_count';
alter table private.order_refunds add column if not exists note text;
alter table private.order_refunds add column if not exists request_id uuid;
alter table private.order_refunds alter column from_bags drop not null;
alter table private.order_refunds alter column to_bags drop not null;
alter table private.order_refunds drop constraint if exists order_refunds_reason_check;
alter table private.order_refunds add constraint order_refunds_reason_check check (reason in ('bag_count', 'quality', 'damage', 'late', 'other'));
alter table private.order_refunds drop constraint if exists order_refunds_bags_check;
alter table private.order_refunds add constraint order_refunds_bags_check check ((reason = 'bag_count') = (from_bags is not null and to_bags is not null) and (reason = 'bag_count' or (request_id is not null and length(note) between 2 and 300)));
create index if not exists order_refunds_request on private.order_refunds (request_id);

-- What each charge on an order still has left, newest first. The tip isn't here: it's the driver's.
create or replace function private.refundable(p_order uuid)
returns table (intent text, cents integer, at timestamptz)
language sql stable security definer set search_path = public
as $$
  select x.intent, (x.taken - coalesce((select sum(f.amount_cents) from private.order_refunds f where f.stripe_payment_intent_id = x.intent and f.status <> 'failed'), 0))::integer, x.at
  from (
    select j.stripe_payment_intent_id as intent, j.captured_cents as taken, j.created_at as at
      from public.job_charges j join public.jobs b on b.id = j.job_id where b.order_id = p_order and j.status = 'captured'
    union all
    -- Money sent back from Stripe's own dashboard, once something records it (amount_refunded, #166).
    select o.stripe_payment_intent_id, o.amount_cents - greatest(0, coalesce((to_jsonb(o) ->> 'amount_refunded')::integer, 0)
        - coalesce((select sum(f.amount_cents) from private.order_refunds f where f.order_id = o.id and f.status <> 'failed'), 0))::integer, o.counted_at from public.orders o
      where o.id = p_order and o.paid and not exists (select 1 from public.jobs b join public.job_charges j on j.job_id = b.id where b.order_id = p_order)
  ) x where x.intent is not null order by x.at desc
$$;
revoke all on function private.refundable(uuid) from public, anon, authenticated;

-- A bag count refund took from the whole charge. Now it takes from what's left of it.
do $$
declare
  v_def text := pg_get_functiondef('public.decide_bag_count(uuid, integer, integer, uuid)'::regprocedure);
  v_from constant text := 'select x.intent, x.taken from (';
  v_to constant text := 'select x.intent, (x.taken - coalesce((select sum(f.amount_cents) from private.order_refunds f where f.stripe_payment_intent_id = x.intent and f.status <> ''failed''), 0))::integer as taken from (';
begin
  if position(v_to in v_def) = 0 then
    if position(v_from in v_def) = 0 then raise exception 'decide_bag_count has changed. Look at it before running this.'; end if;
    execute replace(v_def, v_from, v_to);
  end if;
end;
$$;

create or replace function private.refund_told(p_request uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_order uuid;
  v_user uuid;
  v_cents integer;
  v_key text := 'order-refund-' || p_request;
  v_title text;
  v_body constant text := 'It goes to the card you paid with. Banks usually take 5 to 10 business days to show it.';
begin
  select r.order_id, sum(r.amount_cents)::int into v_order, v_cents from private.order_refunds r where r.request_id = p_request group by r.order_id;
  select user_id into v_user from public.orders where id = v_order;
  if v_user is null then return; end if;
  v_title := '$' || to_char(v_cents / 100.0, 'FM999990.00') || ' is on its way back';
  insert into public.push_dispatches (dedupe_key, user_id, title, body, icon, url, inbox_at, attempt_count, next_attempt_at)
  values (v_key, v_user, v_title, v_body, 'receipt', '/receipt/' || v_order, now(), 1, now()) on conflict (dedupe_key) do nothing;
  if found then
    insert into public.notifications (user_id, title, body, icon, url, dedupe_key) values (v_user, v_title, v_body, 'receipt', '/receipt/' || v_order, v_key);
  end if;
end;
$$;
revoke all on function private.refund_told(uuid) from public, anon, authenticated;

/* Writes the refund before Stripe is asked, and returns what to send. The same request again returns the same rows. */
create or replace function public.start_order_refund(p_order uuid, p_cents integer, p_reason text, p_note text, p_admin uuid, p_request uuid)
returns table (refund_id uuid, intent text, cents integer, attempt integer)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  o public.orders;
  v_left integer := p_cents;
  v_take integer;
  v_note text := btrim(coalesce(p_note, ''));
  r record;
begin
  if not exists (select 1 from public.profiles p where p.id = p_admin and p.is_admin) then
    raise exception 'Admins only' using errcode = '42501', hint = 'admin';
  end if;
  select * into o from public.orders where id = p_order for update;
  if o.id is null then
    raise exception 'That order is gone' using errcode = 'P0002', hint = 'missing';
  end if;

  if exists (select 1 from private.order_refunds f where f.request_id = p_request) then
    if not exists (select 1 from private.order_refunds f where f.request_id = p_request and f.order_id = p_order) then
      raise exception 'That refund is for another order' using errcode = 'P0001', hint = 'other';
    end if;
    update private.order_refunds f set status = 'new', attempt = f.attempt + 1, failure = null, stripe_refund_id = null, updated_at = now() where f.request_id = p_request and f.status = 'failed';
  else
    if coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'admin_console'), false) is not true then
      raise exception 'The admin console is off' using errcode = 'P0001', hint = 'off';
    end if;
    if p_reason is null or p_reason not in ('quality', 'damage', 'late', 'other') or length(v_note) not between 2 and 300 then
      raise exception 'Say why, in a few words' using errcode = '22023', hint = 'why';
    end if;
    if p_cents is null or p_cents < 1 then
      raise exception 'That isn''t a refund' using errcode = '22023', hint = 'amount';
    end if;
    if p_cents > (select coalesce(sum(x.cents), 0) from private.refundable(p_order) x) then
      raise exception 'That''s more than is left on this order' using errcode = 'P0001', hint = 'amount';
    end if;
    -- The published promise is up to $100 per order.
    if p_reason = 'damage' and p_cents + coalesce((select sum(f.amount_cents) from private.order_refunds f where f.order_id = p_order and f.reason = 'damage' and f.status <> 'failed'), 0) > 10000 then
      raise exception 'Damage is covered up to $100 an order' using errcode = 'P0001', hint = 'cap';
    end if;
    for r in select x.intent, x.cents from private.refundable(p_order) x loop
      v_take := least(v_left, r.cents);
      continue when v_take <= 0;
      insert into private.order_refunds (order_id, amount_cents, stripe_payment_intent_id, decided_by, reason, note, request_id)
      values (p_order, v_take, r.intent, p_admin, p_reason, v_note, p_request);
      v_left := v_left - v_take;
    end loop;
  end if;
  return query select f.id, f.stripe_payment_intent_id, f.amount_cents, f.attempt from private.order_refunds f where f.request_id = p_request and f.status = 'new' order by f.created_at, f.id;
end;
$$;
revoke all on function public.start_order_refund(uuid, integer, text, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.start_order_refund(uuid, integer, text, text, uuid, uuid) to service_role;

/* What Stripe said, from our own call or from its webhook, in either order. Now for any refund. */
create or replace function public.finish_order_refund(p_refund uuid, p_attempt integer, p_status text, p_stripe_id text, p_failure text default null)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  f private.order_refunds;
begin
  if p_status not in ('pending', 'succeeded', 'failed') then
    raise exception 'Unknown refund status' using errcode = '22023';
  end if;
  select * into f from private.order_refunds where id = p_refund for update;
  if f.id is null then return false; end if;
  -- An answer about an earlier try, or older news about this one.
  if p_attempt < f.attempt then return true; end if;
  if f.stripe_refund_id is not null and p_stripe_id is not null and f.stripe_refund_id <> p_stripe_id then return true; end if;
  if f.status = p_status or (f.status in ('succeeded', 'failed') and p_status = 'pending') then return true; end if;

  update private.order_refunds set status = p_status, stripe_refund_id = coalesce(p_stripe_id, stripe_refund_id),
    failure = case when p_status = 'failed' then left(coalesce(p_failure, 'Stripe refused it'), 200) end, updated_at = now()
    where id = f.id;

  if p_status = 'failed' then
    update public.claims set status = 'reviewing', resolved_at = null where id = f.claim_id;
    perform public.record_backend_error('order-refund',
      case when f.reason = 'bag_count' then 'A bag count refund failed. Try it again in Admin, Reports.' else 'A refund failed. Try it again in Admin, Orders.' end, null,
      jsonb_build_object('refund', f.id::text, 'order', f.order_id::text));
  elsif f.claim_id is not null then
    if not exists (select 1 from private.order_refunds x where x.claim_id = f.claim_id and x.status in ('new', 'failed')) then
      perform private.count_answer(f.claim_id);
    end if;
  elsif f.request_id is not null and not exists (select 1 from private.order_refunds x where x.request_id = f.request_id and x.status in ('new', 'failed')) then
    perform private.refund_told(f.request_id);
  end if;
  return true;
end;
$$;

/* What went back on an order, for its own customer. */
create or replace function public.my_order_refund_cents(p_order uuid)
returns integer
language sql stable security definer set search_path = public
as $$
  select coalesce(sum(r.amount_cents), 0)::integer from private.order_refunds r join public.orders o on o.id = r.order_id
  where r.order_id = p_order and o.user_id = auth.uid() and r.status in ('pending', 'succeeded')
$$;
revoke all on function public.my_order_refund_cents(uuid) from public, anon;
grant execute on function public.my_order_refund_cents(uuid) to authenticated;

/* Laundry orders, newest first. The search takes a name, a phone number, or an order number. */
create or replace function public.admin_orders(p_search text default null, p_show text default 'all', p_before timestamptz default null, p_limit integer default 30)
returns table (id uuid, customer text, phone text, city text, stage text, scheduled_for timestamptz, created_at timestamptz, bags integer, counted boolean, amount_cents integer, paid boolean, payment_status text, refunded_cents integer, open_reports integer, driver text)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_text text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_digits text := regexp_replace(coalesce(p_search, ''), '\D', '', 'g');
  v_code text := regexp_replace(lower(coalesce(p_search, '')), '[^0-9a-f]', '', 'g');
begin
  perform private.need_admin();
  if p_show not in ('all', 'open', 'unpaid', 'reports') then
    raise exception 'Unknown list' using errcode = '22023';
  end if;
  return query
  select o.id, p.full_name, p.phone, a.city, o.stage::text, o.scheduled_for, o.created_at, o.bag_count, o.counted_at is not null, o.amount_cents, coalesce(o.paid, false), o.payment_status,
    coalesce((select sum(r.amount_cents)::int from private.order_refunds r where r.order_id = o.id and r.status in ('pending', 'succeeded')), 0),
    (select count(*)::int from public.claims c where c.order_id = o.id and c.status <> 'resolved'),
    (select f.full_name from public.stops s join public.profiles f on f.id = s.assigned_driver_id where s.order_id = o.id and s.status in ('pending', 'enroute') order by s.service_date, s.kind limit 1)
  from public.orders o left join public.profiles p on p.id = o.user_id left join public.addresses a on a.id = o.address_id
  where (p_before is null or o.created_at < p_before)
    and (v_text is null or position(v_text in lower(coalesce(p.full_name, ''))) > 0
      or (length(v_digits) >= 4 and position(v_digits in regexp_replace(coalesce(p.phone, ''), '\D', '', 'g')) > 0)
      or (length(v_code) >= 4 and v_code = regexp_replace(v_text, '[^0-9a-z]', '', 'g') and (replace(o.id::text, '-', '') like v_code || '%' or o.id::text like '%' || v_code)))
    and case p_show
      when 'open' then o.stage <> 'delivered' and o.payment_status <> 'canceled'
      when 'unpaid' then o.counted_at is not null and o.paid is not true and o.amount_cents > 0
      when 'reports' then exists (select 1 from public.claims c where c.order_id = o.id and c.status <> 'resolved')
      else true end
  order by o.created_at desc, o.id limit least(greatest(coalesce(p_limit, 30), 1), 100);
end;
$$;

/* One order, whole. */
create or replace function public.admin_order(p_order uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v jsonb;
begin
  perform private.need_admin();
  select jsonb_build_object(
    'id', o.id, 'customer', p.full_name, 'phone', p.phone, 'address', concat_ws(', ', nullif(concat_ws(' ', a.line1, a.line2), ''), a.city), 'stage', o.stage, 'created_at', o.created_at, 'scheduled_for', o.scheduled_for,
    'bags_booked', o.estimated_bag_count, 'bags', o.bag_count, 'counted_at', o.counted_at, 'preferences', o.preferences, 'on_demand', exists (select 1 from public.jobs j where j.order_id = o.id and j.mode = 'on_demand'),
    'amount_cents', o.amount_cents, 'paid', coalesce(o.paid, false), 'payment_status', o.payment_status, 'payment_failed_at', o.payment_failed_at, 'promo_code', o.promo_code, 'tip_cents', o.tip_cents, 'tip_status', o.tip_status,
    'refundable_cents', (select coalesce(sum(greatest(x.cents, 0)), 0) from private.refundable(o.id) x),
    'stops', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'date', s.service_date, 'status', s.status, 'driver', d.full_name, 'driver_phone', d.phone, 'done_at', s.completed_at, 'exception', s.exception, 'exception_note', s.exception_note, 'photo', s.proof_photo_path) order by s.kind), '[]')
      from public.stops s left join public.profiles d on d.id = s.assigned_driver_id where s.order_id = o.id),
    'bag_list', (select coalesce(jsonb_agg(jsonb_build_object('tag', b.tag_id, 'custody', b.custody, 'at', b.custody_at) order by b.seq), '[]') from public.bags b where b.order_id = o.id),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'issue', c.issue, 'details', c.details, 'status', c.status, 'at', c.created_at) order by c.created_at desc), '[]') from public.claims c where c.order_id = o.id),
    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('request_id', x.request_id, 'reason', x.reason, 'note', x.note, 'cents', x.cents, 'status', x.status, 'failure', x.failure, 'by', x.by, 'at', x.at) order by x.at desc), '[]') from (
      select r.request_id, r.reason, max(r.note) as note, sum(r.amount_cents)::int as cents, max(r.failure) as failure, max(d.full_name) as by, min(r.created_at) as at,
        case when bool_or(r.status = 'failed') then 'failed' when bool_or(r.status = 'new') then 'new' when bool_or(r.status = 'pending') then 'pending' else 'succeeded' end as status
      from private.order_refunds r left join public.profiles d on d.id = r.decided_by where r.order_id = o.id group by r.request_id, r.claim_id, r.reason) x)
  ) into v
  from public.orders o left join public.profiles p on p.id = o.user_id left join public.addresses a on a.id = o.address_id where o.id = p_order;
  if v is null then
    raise exception 'That order is gone' using errcode = 'P0002', hint = 'missing';
  end if;
  return v;
end;
$$;

-- ── Drivers ──
create table if not exists private.driver_pauses (
  driver_id uuid primary key references public.profiles (id) on delete cascade,
  note text not null check (length(note) between 2 and 300),
  paused_by uuid references public.profiles (id) on delete set null,
  paused_at timestamptz not null default now()
);
alter table private.driver_pauses enable row level security;
revoke all on table private.driver_pauses from public, anon, authenticated;

create or replace function public.admin_drivers()
returns table (id uuid, name text, phone text, vehicle text, plate text, online_since timestamptz, paused_at timestamptz, paused_note text, license_expires date, insurance_expires date, open_today integer, done_today integer, done_week integer, rating numeric, ratings integer)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  perform private.need_admin();
  return query
  select p.id, coalesce(nullif(btrim(p.full_name), ''), 'No name'), coalesce(p.phone, a.phone), nullif(concat_ws(' ', a.vehicle_color, a.vehicle_make, a.vehicle_model), ''), a.vehicle_plate,
    (select s.started_at from public.driver_shifts s where s.driver_id = p.id and s.ended_at is null limit 1), x.paused_at, x.note, a.license_expires, a.insurance_expires,
    (select count(*)::int from public.stops s where s.assigned_driver_id = p.id and s.service_date = v_today and s.status in ('pending', 'enroute')),
    (select count(*)::int from public.stops s where s.assigned_driver_id = p.id and s.status = 'completed' and (s.completed_at at time zone 'America/Los_Angeles')::date = v_today),
    (select count(*)::int from public.stops s where s.assigned_driver_id = p.id and s.status = 'completed' and (s.completed_at at time zone 'America/Los_Angeles')::date > v_today - 7),
    r.avg, coalesce(r.n, 0)
  from public.profiles p left join public.driver_applications a on a.user_id = p.id left join private.driver_pauses x on x.driver_id = p.id
  left join lateral (
    select round(avg(t.driver), 1) as avg, count(t.driver)::int as n from public.ratings t
    where t.order_id in (select s.order_id from public.stops s where s.assigned_driver_id = p.id and s.kind = 'laundry_return' and s.status = 'completed')
  ) r on true
  where p.is_driver or x.driver_id is not null
  order by (x.driver_id is not null), p.full_name, p.id;
end;
$$;

/* No more stops until someone lets them back. What they hadn't started goes back to be assigned. */
create or replace function public.pause_driver(p_driver uuid, p_note text)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_note text := btrim(coalesce(p_note, ''));
  v_admin uuid := auth.uid();
  v_freed integer;
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
begin
  perform private.need_admin(true);
  if length(v_note) not between 2 and 300 then
    raise exception 'Say why, in a few words' using errcode = '22023', hint = 'why';
  end if;
  perform 1 from public.profiles where id = p_driver for update;
  if exists (select 1 from private.driver_pauses where driver_id = p_driver) then return 0; end if;
  if not exists (select 1 from public.profiles where id = p_driver and is_driver) then
    raise exception 'That person isn''t a driver' using errcode = 'P0001', hint = 'driver';
  end if;
  if exists (select 1 from public.jobs j where j.driver_id = p_driver and j.mode = 'on_demand' and j.state in ('accepted', 'en_route', 'arrived'))
     or exists (select 1 from public.stops s join public.bags b on b.order_id = s.order_id where s.assigned_driver_id = p_driver
       and ((s.kind = 'laundry_pickup' and b.custody = 'picked_up') or (s.kind = 'laundry_return' and b.custody = 'out_for_delivery')))
     or exists (select 1 from public.stops d where d.assigned_driver_id = p_driver and d.kind = 'retail_dropoff' and d.status in ('pending', 'enroute')
       and exists (select 1 from public.stops k where k.kind = 'retail_store_pickup' and k.status = 'completed' and (k.shop_order_id = d.shop_order_id or k.retail_order_id = d.retail_order_id))) then
    raise exception 'They have someone''s bags in the car. Get those dropped off first, then pause them.' using errcode = 'P0001', hint = 'aboard';
  end if;
  insert into private.driver_pauses (driver_id, note, paused_by) values (p_driver, v_note, v_admin);
  -- An admin tapped it, but it's the server that takes the role and the stops back.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
  update public.driver_shifts set ended_at = greatest(now(), started_at) where driver_id = p_driver and ended_at is null;
  update public.route_offers set state = 'withdrawn', answered_at = now() where driver_id = p_driver and state = 'open';
  update public.stops set assigned_driver_id = null, status = 'pending' where assigned_driver_id = p_driver and status in ('pending', 'enroute');
  get diagnostics v_freed = row_count;
  update public.profiles set is_driver = false where id = p_driver;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true), set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform private.tell(p_driver, 'Your driving is paused', 'Rapidual paused your account for now. Call support to talk it through.', '/notifications', 'driver-paused-' || p_driver || '-' || extract(epoch from now())::bigint);
  return v_freed;
end;
$$;

create or replace function public.resume_driver(p_driver uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform private.need_admin();
  delete from private.driver_pauses where driver_id = p_driver;
  if not found then return; end if;
  insert into private.driver_grants (user_id, txid) values (p_driver, txid_current()) on conflict (user_id) do update set txid = excluded.txid;
  update public.profiles set is_driver = true where id = p_driver;
  delete from private.driver_grants where user_id = p_driver;
  perform private.tell(p_driver, 'You can drive again', 'Go online when you''re ready.', '/manifest', 'driver-resumed-' || p_driver || '-' || extract(epoch from now())::bigint);
end;
$$;

revoke all on function public.admin_live_board(date), public.admin_daily(integer), public.admin_orders(text, text, timestamptz, integer), public.admin_order(uuid), public.admin_drivers(), public.pause_driver(uuid, text), public.resume_driver(uuid) from public, anon;
grant execute on function public.admin_live_board(date), public.admin_daily(integer), public.admin_orders(text, text, timestamptz, integer), public.admin_order(uuid), public.admin_drivers(), public.pause_driver(uuid, text), public.resume_driver(uuid) to authenticated;
