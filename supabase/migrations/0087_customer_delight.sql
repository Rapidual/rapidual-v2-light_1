-- What makes an order feel looked after: who's coming and when, a message at each
-- step, and credit for bringing a friend. Every part is off until its switch is set.
--
--   delight.eta      who has a laundry order, how many stops are first, and when
--   delight.stages   messages for steps that had none
--   delight.home     "Pick up now" first on Home, and their own counts
--   referrals        needs both amounts too. Thomas sets them. There's no default.

insert into public.app_settings (key, value) values
  ('delight', '{"eta": false, "stages": false, "home": false}'),
  ('referrals', '{"enabled": false, "friend_cents": null, "credit_cents": null, "max_friends": 20}')
on conflict (key) do nothing;

create or replace function private.delight(p_part text)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((select (value ->> p_part)::boolean from public.app_settings where key = 'delight'), false) $$;

/* The two amounts, or nothing. Half an offer isn't one. */
create or replace function private.referral_terms()
returns table (friend_cents integer, credit_cents integer, max_friends integer)
language sql stable security definer set search_path = public
as $$
  select (value ->> 'friend_cents')::integer, (value ->> 'credit_cents')::integer, coalesce((value ->> 'max_friends')::integer, 20)
  from public.app_settings where key = 'referrals' and (value ->> 'enabled')::boolean
    and (value ->> 'friend_cents')::integer between 100 and 2500 and (value ->> 'credit_cents')::integer between 100 and 2500
$$;

create or replace function public.delight()
returns jsonb language sql stable security definer set search_path = public
as $$ select jsonb_build_object('eta', private.delight('eta'), 'stages', private.delight('stages'), 'home', private.delight('home'), 'referrals', exists (select 1 from private.referral_terms())) $$;

-- ── Who's coming, and when ──

/* The routing engine's arrival time for a stop, in minutes past midnight, and the open stops before it.
   A plan from this morning, or a time that has come and gone, isn't one. */
create or replace function private.stop_plan(p_stop uuid, out eta_min numeric, out ahead integer)
language plpgsql stable security definer set search_path = public
as $$
declare
  d public.stops;
  v_now integer := extract(hour from now() at time zone 'America/Los_Angeles') * 60 + extract(minute from now() at time zone 'America/Los_Angeles');
begin
  select * into d from public.stops where id = p_stop;
  if d.assigned_driver_id is null then return; end if;
  if to_regclass('public.route_plans') is not null and to_regclass('public.route_plan_stops') is not null then
    execute $q$ select s.eta_min + coalesce(s.wait_min, 0), (select count(*) from public.route_plan_stops b join public.stops x on x.id = b.stop_id
          where b.plan_id = p.id and b.seq < s.seq and x.status in ('pending', 'enroute'))
      from public.route_plan_stops s join public.route_plans p on p.id = s.plan_id
      where s.stop_id = $1 and p.driver_id = $2 and p.service_date = $3 and p.computed_at > now() - interval '45 minutes' and s.eta_min + coalesce(s.wait_min, 0) >= $4 - 10 $q$
    into eta_min, ahead using d.id, d.assigned_driver_id, d.service_date, v_now;
  end if;
  ahead := case when d.status = 'enroute' then 0 else coalesce(ahead, (select count(*) from public.stops x where x.assigned_driver_id = d.assigned_driver_id and x.service_date = d.service_date
    and x.status in ('pending', 'enroute') and x.id <> d.id and (x.status = 'enroute' or x.seq < d.seq))) end;
end;
$$;

/* "around 4:20 PM", rounded to five minutes, for a message. Null without a plan. */
create or replace function private.stop_eta_words(p_stop uuid)
returns text language sql stable security definer set search_path = public
as $$ select 'around ' || to_char(time '00:00' + make_interval(mins => (round(t.eta_min / 5) * 5)::integer), 'FMHH12:MI AM') from private.stop_plan(p_stop) t where t.eta_min is not null $$;

/* For the customer whose order it is, on the day, once a driver has said yes. The driver's position
   is there only while this door is their next stop, and only if it's under 90 seconds old. */
create or replace function public.laundry_tracking(p_order uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  o public.orders;
  d public.stops;
  t record;
  v jsonb;
begin
  select * into o from public.orders where id = p_order and user_id = auth.uid();
  if o.id is null then raise exception 'That order is gone' using errcode = 'P0002'; end if;
  if not private.delight('eta') then return null; end if;
  select * into d from public.stops s where s.order_id = o.id and s.status in ('pending', 'enroute')
    and s.kind = (case when o.stage in ('scheduled', 'driver_enroute_pickup') then 'laundry_pickup' else 'laundry_return' end)::public.stop_kind
    and s.service_date = (now() at time zone 'America/Los_Angeles')::date;
  if d.assigned_driver_id is null or d.accepted_at is null then return null; end if;
  -- Bags still at WashHQ aren't on their way, whatever the plan says.
  if d.kind = 'laundry_return' and d.status = 'pending' and exists (select 1 from public.bags b where b.order_id = o.id and b.custody not in ('ready', 'out_for_delivery')) then return null; end if;
  select * into t from private.stop_plan(d.id);
  select jsonb_build_object('leg', case when d.kind = 'laundry_pickup' then 'pickup' else 'return' end,
      'driver', split_part(btrim(coalesce(a.legal_name, p.full_name, 'Your driver')), ' ', 1),
      'vehicle', nullif(concat_ws(' ', a.vehicle_color, a.vehicle_make, a.vehicle_model), ''), 'plate', a.vehicle_plate,
      'picked_up', d.kind = 'laundry_return', 'stops_ahead', t.ahead, 'eta_min', t.eta_min,
      'door', case when d.lat is not null and d.lng is not null then jsonb_build_object('lat', d.lat, 'lng', d.lng) end,
      'at', case when t.ahead = 0 and l.driver_id is not null then jsonb_build_object('lat', l.lat, 'lng', l.lng) end)
    into v
  from public.profiles p left join public.driver_applications a on a.user_id = p.id and a.status = 'approved'
  left join public.driver_locations l on l.driver_id = p.id and l.seen_at > now() - interval '90 seconds'
  where p.id = d.assigned_driver_id;
  return v;
end;
$$;

-- ── A message at each step ──

alter table public.notification_choices drop constraint if exists notification_choices_muted_check;
alter table public.notification_choices add constraint notification_choices_muted_check check (
  muted <@ array['laundry.picked_up', 'laundry.at_washhq', 'laundry.out_for_return', 'laundry.delivered', 'laundry.driver_on_way', 'job.accepted', 'job.on_way', 'shop.on_way', 'shop.delivered']
  and array_position(muted, null) is null
);

create or replace function public.enqueue_laundry_status_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_key text;
  v_icon text;
  v_driver text;
  v_when text;
begin
  if new.stage is not distinct from old.stage then
    return new;
  end if;

  if new.stage = 'driver_enroute_pickup' and private.delight('stages')
     and not exists (select 1 from public.jobs j where j.order_id = new.id and j.mode = 'on_demand') then
    -- A "Pick up now" customer hears this from their trip instead.
    v_event := 'laundry.driver_on_way';
    v_key := 'driver_on_way:' || to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM-DD');
    v_icon := 'car';
    select nullif(btrim(p.full_name), ''), private.stop_eta_words(s.id) into v_driver, v_when
    from stops s left join profiles p on p.id = s.assigned_driver_id
    where s.order_id = new.id and s.kind = 'laundry_pickup' limit 1;
  elsif new.stage = 'picked_up' then
    v_event := 'laundry.picked_up';
    v_key := 'picked_up';
    v_icon := 'checkmark-circle';
  elsif new.stage = 'at_washhq' then
    v_event := 'laundry.at_washhq';
    v_key := 'at_washhq';
    v_icon := 'business';
  elsif new.stage = 'driver_enroute_delivery' then
    v_event := 'laundry.out_for_return';
    v_key := 'out_for_return';
    v_icon := 'car';
    select nullif(btrim(p.full_name), ''), case when private.delight('stages') then private.stop_eta_words(s.id) end
      into v_driver, v_when
    from stops s
    join profiles p on p.id = s.assigned_driver_id
    where s.order_id = new.id
      and s.kind = 'laundry_return'
      and s.assigned_driver_id is not null
    limit 1;
  elsif new.stage = 'delivered' then
    v_event := 'laundry.delivered';
    v_key := 'delivered';
    v_icon := 'home';
  else
    return new;
  end if;

  perform set_config('push.source', 'enqueue_laundry_status_push', true);
  begin
    perform public.dispatch_push(
      new.user_id,
      'laundry:' || new.id::text || ':' || v_key,
      v_event,
      jsonb_strip_nulls(jsonb_build_object(
        'bagCount', new.bag_count,
        'driverName', v_driver,
        'arrivalWindow', v_when
      )),
      v_icon,
      '/orders/' || new.id::text
    );
  exception
    when others then
      perform private.record_http_dispatch_error('enqueue_laundry_status_push', sqlstate, sqlerrm);
      raise warning 'push enqueue failed for order %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

/* "Pick up now" had no messages. Someone who put their phone down never heard the driver was outside. */
create or replace function private.tell_job_step()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_event text := case new.state when 'accepted' then 'job.accepted' when 'en_route' then 'job.on_way' when 'arrived' then 'job.arrived' when 'no_driver' then 'job.no_driver' when 'expired' then 'job.expired' end;
  v_driver text;
  v_vehicle text;
begin
  if v_event is null or new.mode <> 'on_demand' or new.user_id is null or not private.delight('stages') then return new; end if;
  -- Before the card is held there was nothing to look for, so there's nothing to say.
  if v_event = 'job.expired' and new.hold_confirmed_at is null then return new; end if;
  select coalesce(a.legal_name, p.full_name), nullif(concat_ws(' ', a.vehicle_color, a.vehicle_make, a.vehicle_model), '') into v_driver, v_vehicle
  from public.profiles p left join public.driver_applications a on a.user_id = p.id and a.status = 'approved' where p.id = new.driver_id;
  perform set_config('push.source', 'tell_job_step', true);
  begin
    -- A second driver is news. The same one twice isn't.
    perform public.dispatch_push(new.user_id, 'job:' || new.id || ':' || new.state || ':' || coalesce(new.driver_id::text, extract(epoch from new.search_started_at)::text, ''), v_event,
      jsonb_strip_nulls(jsonb_build_object('driverName', v_driver, 'vehicle', v_vehicle)), 'car', '/pickup-now');
  exception when others then
    raise warning 'push enqueue failed for job %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;
drop trigger if exists tell_job_step on public.jobs;
create trigger tell_job_step after update of state on public.jobs for each row when (new.state is distinct from old.state) execute function private.tell_job_step();

create or replace function private.tell_shop_step()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_driver text;
begin
  if new.delivery is not distinct from old.delivery or new.delivery not in ('on_the_way', 'delivered') then return new; end if;
  if new.user_id is null or not private.delight('stages') then return new; end if;
  select p.full_name into v_driver from public.stops s join public.profiles p on p.id = s.assigned_driver_id where s.shop_order_id = new.id and s.kind = 'retail_dropoff' limit 1;
  perform set_config('push.source', 'tell_shop_step', true);
  begin
    perform public.dispatch_push(new.user_id, 'shop:' || new.id || ':' || new.delivery, case new.delivery when 'on_the_way' then 'shop.on_way' else 'shop.delivered' end,
      jsonb_strip_nulls(jsonb_build_object('driverName', v_driver)), case new.delivery when 'on_the_way' then 'car' else 'home' end, '/shop/order/' || new.id);
  exception when others then
    raise warning 'push enqueue failed for shop order %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;
drop trigger if exists tell_shop_step on public.shop_orders;
create trigger tell_shop_step after update on public.shop_orders for each row execute function private.tell_shop_step();

-- Someone who rated Rapidual and skipped the driver was saved as giving the driver one star.
-- Skipping it now saves nothing about the driver.
alter table public.ratings alter column driver drop not null;

-- ── Bring a friend ──

/* Money off a later pickup. The code goes on an order like a promo code, so the charge, the receipt, and
   every refund already know how to price it. It's used while an order holds it, and free again if that's canceled. */
create table if not exists public.customer_credits (
  code text primary key check (code ~ '^CR[0-9]{3,4}-[A-Z0-9]{6}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  cents integer not null check (cents between 100 and 2500),
  reason text not null check (reason in ('friend', 'thanks')),
  -- The new customer, on both sides of it. One credit each, ever.
  friend_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (split_part(substr(code, 3), '-', 1)::integer = cents)
);
create unique index if not exists customer_credits_once on public.customer_credits (friend_id, reason);
create index if not exists customer_credits_user on public.customer_credits (user_id);
alter table public.customer_credits enable row level security;
revoke all on table public.customer_credits from public, anon, authenticated;
grant select on table public.customer_credits to authenticated;
grant all on table public.customer_credits to service_role;
drop policy if exists "own credits" on public.customer_credits;
create policy "own credits" on public.customer_credits for select to authenticated using (user_id = (select auth.uid()));

-- What the friend's code was worth on the day. Changing the offer later doesn't change a promise.
alter table public.referrals add column if not exists thanks_cents integer check (thanks_cents between 100 and 2500);
-- This let anyone write who referred them. Only the functions below do now.
drop policy if exists "own referral" on public.referrals;
drop policy if exists "read own referral" on public.referrals;
create policy "read own referral" on public.referrals for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete, truncate on table public.referrals from anon, authenticated;

create or replace function private.random_code(p_len integer)
returns text language sql volatile set search_path = public, extensions
as $$ select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + (get_byte(b.v, i) % 31), 1), '') from (select extensions.gen_random_bytes(p_len) as v) b, generate_series(0, p_len - 1) i $$;

create or replace function private.give_credit(p_user uuid, p_cents integer, p_reason text, p_friend uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  insert into public.customer_credits (code, user_id, cents, reason, friend_id)
  values ('CR' || lpad(p_cents::text, 3, '0') || '-' || private.random_code(6), p_user, p_cents, p_reason, p_friend)
  on conflict (friend_id, reason) do nothing;
  return found;
end;
$$;

/* Their code, made the first time they look, and what it has earned. Null while it's off. */
create or replace function public.my_referral()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  t record;
  r public.referrals;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into t from private.referral_terms();
  if t.friend_cents is null then return null; end if;
  for i in 1..5 loop
    select * into r from public.referrals where user_id = auth.uid();
    exit when r.user_id is not null;
    insert into public.referrals (user_id, code) values (auth.uid(), private.random_code(6)) on conflict do nothing;
  end loop;
  return jsonb_build_object('code', r.code, 'friend_cents', t.friend_cents, 'credit_cents', t.credit_cents,
    'joined', (select count(*) from public.referrals x where x.referred_by = auth.uid()),
    'earned_cents', (select coalesce(sum(c.cents), 0) from public.customer_credits c where c.user_id = auth.uid() and c.reason = 'thanks'),
    'can_use_code', r.referred_by is null and not exists (select 1 from public.orders o where o.user_id = auth.uid()),
    'credits', (select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'cents', c.cents, 'reason', c.reason,
        'used', exists (select 1 from public.orders o where o.user_id = c.user_id and o.promo_code = c.code)) order by c.created_at desc), '[]')
      from public.customer_credits c where c.user_id = auth.uid()));
end;
$$;

/* A friend's code, before a first pickup. Their credit is there right away. */
create or replace function public.use_referral(p_code text)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  t record;
  v_from uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into t from private.referral_terms();
  if t.friend_cents is null then raise exception 'Friend codes aren''t open right now.' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('referral:' || auth.uid(), 0));
  select user_id into v_from from public.referrals where code = upper(btrim(p_code));
  if v_from is null then raise exception 'That code isn''t valid.' using errcode = 'P0001'; end if;
  if v_from = auth.uid() then raise exception 'That''s your own code. Send it to a friend.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.referrals where user_id = auth.uid() and referred_by is not null)
     or exists (select 1 from public.customer_credits where friend_id = auth.uid() and reason = 'friend') then
    raise exception 'You already used a friend''s code.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.orders where user_id = auth.uid()) then raise exception 'Friend codes are for a first pickup.' using errcode = 'P0001'; end if;
  insert into public.referrals (user_id, code, referred_by, thanks_cents) values (auth.uid(), private.random_code(6), v_from, t.credit_cents)
  on conflict (user_id) do update set referred_by = excluded.referred_by, thanks_cents = excluded.thanks_cents;
  perform private.give_credit(auth.uid(), t.friend_cents, 'friend', auth.uid());
  return t.friend_cents;
end;
$$;

/* The friend's first laundry is home and paid for. Now it's earned. */
create or replace function private.earn_referral()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  r public.referrals;
  v_max integer := coalesce((select (value ->> 'max_friends')::integer from public.app_settings where key = 'referrals'), 20);
begin
  select * into r from public.referrals where user_id = new.user_id;
  if r.referred_by is null or r.thanks_cents is null or coalesce(new.amount_cents, 0) <= 0 then return new; end if;
  -- One at a time for each person, so two friends finishing together can't pass the limit.
  perform pg_advisory_xact_lock(hashtextextended('referral:' || r.referred_by, 0));
  if (select count(*) from public.customer_credits where user_id = r.referred_by and reason = 'thanks') >= v_max then return new; end if;
  -- Two accounts at one door is one household, not a friend.
  if exists (select 1 from public.addresses a join public.addresses b on lower(btrim(a.line1)) = lower(btrim(b.line1)) and coalesce(lower(btrim(a.line2)), '') = coalesce(lower(btrim(b.line2)), '') and a.zip = b.zip
    where a.id = new.address_id and b.user_id = r.referred_by) then return new; end if;
  if private.give_credit(r.referred_by, r.thanks_cents, 'thanks', new.user_id) then
    perform private.tell(r.referred_by, 'You earned $' || to_char(r.thanks_cents / 100.0, 'FM990.00'), 'A friend''s first laundry is done. It''s ready for your next pickup.', '/refer', 'referral-' || new.user_id);
  end if;
  return new;
exception when others then
  -- A thank-you never stops a delivery.
  raise warning 'referral credit failed for order %: %', new.id, sqlerrm;
  return new;
end;
$$;
drop trigger if exists earn_referral on public.orders;
-- No column list: another trigger works the stage out from the scans, and "update of" would miss that.
create trigger earn_referral after update on public.orders for each row
  -- The paid flag, not the status: "Pick up now" finishes as charged, and a small refund doesn't undo a first order.
  when (new.stage = 'delivered' and new.paid and new.payment_status <> 'refunded' and (old.stage is distinct from new.stage or old.paid is distinct from new.paid)) execute function private.earn_referral();

create or replace function public.enforce_promo_once()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.promo_code := nullif(upper(btrim(new.promo_code)), '');

  if tg_op = 'UPDATE' then
    if new.promo_code is not distinct from old.promo_code and new.user_id is not distinct from old.user_id then
      return new;
    end if;
    -- The price is set when WashHQ counts. A customer can't change the code after that.
    if old.counted_at is not null and coalesce(auth.role(), '') in ('authenticated', 'anon') then
      new.promo_code := old.promo_code;
      return new;
    end if;
  end if;

  if new.promo_code is null or new.user_id is null then
    return new;
  end if;

  -- A credit is a code only its owner can use. The amount is in the code, and we wrote it.
  if new.promo_code like 'CR%-%' and not exists (select 1 from public.customer_credits c where c.code = new.promo_code and c.user_id = new.user_id) then
    raise exception 'That code isn''t valid.' using hint = 'promo_invalid';
  end if;

  -- Two bookings at the same moment take turns here, so both can't use it.
  perform pg_advisory_xact_lock(hashtextextended('promo:' || new.user_id::text || ':' || new.promo_code, 0));
  if exists (
    select 1 from public.orders o
    where o.user_id = new.user_id and o.id <> new.id and upper(btrim(o.promo_code)) = new.promo_code
  ) then
    raise exception 'You already used that code.' using hint = 'promo_used';
  end if;
  return new;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['private.delight(text)', 'private.referral_terms()', 'private.stop_plan(uuid)', 'private.stop_eta_words(uuid)', 'private.tell_job_step()', 'private.tell_shop_step()', 'private.random_code(integer)', 'private.give_credit(uuid, integer, text, uuid)', 'private.earn_referral()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['public.delight()', 'public.laundry_tracking(uuid)', 'public.my_referral()', 'public.use_referral(text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
