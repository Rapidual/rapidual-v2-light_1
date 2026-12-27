-- Codes on "Pick up now" and on store delivery, a scan for every bag at every hand-off, and help that knows the order.
-- bag_checks and order_help are off until the founder says on. Codes follow partner_codes. A driver moving a bag without scanning it is refused either way.
insert into public.app_settings (key, value) values ('bag_checks', '{"enabled": false, "testers": []}'), ('order_help', '{"enabled": false, "testers": []}') on conflict (key) do nothing;
alter table public.jobs add column if not exists promo_code text;
alter table public.shop_orders add column if not exists promo_code text;
alter table public.shop_orders add column if not exists delivery_off_cents integer not null default 0;
alter table private.partner_codes add column if not exists delivery_percent integer not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'shop_orders_delivery_off_cents_check') then alter table public.shop_orders add constraint shop_orders_delivery_off_cents_check check (delivery_off_cents >= 0); end if;
  if not exists (select 1 from pg_constraint where conname = 'partner_codes_delivery_percent_check') then alter table private.partner_codes add constraint partner_codes_delivery_percent_check check (delivery_percent between 0 and 100); end if;
end;
$$;
create index if not exists jobs_code on public.jobs (promo_code) where promo_code is not null;
create index if not exists shop_orders_code on public.shop_orders (promo_code) where promo_code is not null;

-- ── Codes ──────────────────────────────────────────────────
/* A pickup that's been asked for and has no order yet keeps its code. Once a driver takes it, the order has it. */
create or replace function private.job_has_code(p_user uuid, p_code text)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.jobs j where j.user_id = p_user and j.promo_code = p_code and j.order_id is null and j.state not in ('canceled', 'expired')) $$;
create or replace function private.from_job(p_order uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select p_order is not null and exists (select 1 from private.on_demand_orders d where d.order_id = p_order) $$;

create or replace function private.partner_code_check(p_code text, p_user uuid, p_order uuid, p_lock boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_priced boolean := v_code ~ '^(P[0-9]{2}|D[0-9]{4})-';
  c private.partner_codes;
  v_say text;
begin
  if v_code = '' or p_user is null then return '{}'; end if;
  if p_lock then select * into c from private.partner_codes x where case when v_priced then x.priced = v_code else x.code = v_code end for update;
  else select * into c from private.partner_codes x where case when v_priced then x.priced = v_code else x.code = v_code end; end if;
  -- We said yes when they asked for the pickup, and held that price. A driver accepting is not the time to change our mind.
  if c.code is not null and private.from_job(p_order) and private.job_has_code(p_user, c.priced) then return jsonb_build_object('code', c.code, 'priced', c.priced); end if;
  -- Nobody can write terms of their own. Off, one of these is just a code we don't know.
  if c.code is null or not private.switch_on('partner_codes', p_user) then return case when v_priced then jsonb_build_object('say', 'That code isn''t valid.') else '{}' end; end if;
  v_say := case
    when not c.active then 'That code isn''t valid.'
    when c.ends_on < (now() at time zone 'America/Los_Angeles')::date then 'That code has ended.'
    when exists (select 1 from public.orders o where o.user_id = p_user and o.id is distinct from p_order and o.promo_code = c.priced) or private.job_has_code(p_user, c.priced) then 'You already used that code.'
    when c.first_only and exists (select 1 from public.orders o where o.user_id = p_user and o.id is distinct from p_order) then 'That code is for a first pickup.'
    when c.max_uses <= private.code_uses(c.code, c.priced, p_order, null) then 'That code has been used up.' end;
  return jsonb_strip_nulls(jsonb_build_object('code', c.code, 'priced', c.priced, 'say', v_say));
end;
$$;
/* Laundry orders, pickups on their way, and store orders all count toward the limit. */
create or replace function private.code_uses(p_code text, p_priced text, p_order uuid, p_shop uuid)
returns integer language sql stable security definer set search_path = public
as $$ select ((select count(*) from private.partner_uses u where u.code = p_code and u.order_id is distinct from p_order)
  + (select count(*) from public.jobs j where j.promo_code = p_priced and j.order_id is null and j.state not in ('canceled', 'expired'))
  + (select count(*) from public.shop_orders o where o.promo_code = p_priced and o.id is distinct from p_shop and o.state not in ('canceled', 'expired')))::integer $$;

/* Any code, for a pickup now. {"priced"} is what to charge by. {"say"} is why not. */
create or replace function private.pickup_code(p_user uuid, p_code text, p_lock boolean)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare
  v jsonb := private.partner_code_check(p_code, p_user, null, p_lock);
  v_code text := coalesce(v ->> 'priced', upper(btrim(p_code)));
begin
  if v ->> 'say' is not null then return v; end if;
  if public.quote_laundry_charge(1, v_code) ->> 'promo_code' is null or (v_code like 'CR%-%' and not exists (select 1 from public.customer_credits c where c.code = v_code and c.user_id = p_user)) then return jsonb_build_object('say', 'That code isn''t valid.'); end if;
  if private.job_has_code(p_user, v_code) or exists (select 1 from public.orders o where o.user_id = p_user and upper(btrim(o.promo_code)) = v_code) then return jsonb_build_object('say', 'You already used that code.'); end if;
  return jsonb_build_object('priced', v_code);
end;
$$;
create or replace function public.check_pickup_code(p_user uuid, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$ begin perform private.server_only(); return private.pickup_code(p_user, p_code, false); end $$;

/* open_job, with a code. The database works out what comes off, and everything happens or nothing does. */
create or replace function public.open_job_with_code(
  p_user uuid, p_address uuid, p_bags integer, p_bag_cents integer, p_seen_cents integer, p_client_request uuid, p_code text,
  p_handoff text default 'in_person', p_instructions text default null, p_return_mode text default 'scheduled')
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v public.jobs;
  c jsonb;
  v_list integer; v_off integer;
begin
  perform private.server_only();
  select * into v from public.jobs where user_id = p_user and client_request_id = p_client_request;
  if v.id is not null then return to_jsonb(v); end if;
  -- One of theirs at a time, with this code or a scheduled pickup's.
  perform pg_advisory_xact_lock(hashtextextended('promo:' || p_user::text || ':' || upper(btrim(p_code)), 0));
  c := private.pickup_code(p_user, p_code, true);
  if c ->> 'say' is not null then raise exception '%', c ->> 'say' using errcode = 'P0001', hint = 'code'; end if;
  v_list := (public.quote_laundry_charge(p_bags) ->> 'amount_cents')::integer;
  v_off := (public.quote_laundry_charge(p_bags, c ->> 'priced') ->> 'discount_cents')::integer;
  if p_bag_cents is distinct from v_list - v_off then raise exception 'The price changed' using errcode = 'P0001', hint = 'price'; end if;
  v := public.open_job(p_user, p_address, p_bags, v_list, p_seen_cents + v_off, p_client_request, p_handoff, p_instructions, p_return_mode);
  update public.jobs set bag_cents = v_list - v_off, promo_code = c ->> 'priced' where id = v.id returning * into v;
  return to_jsonb(v);
end;
$$;
/* The order a driver's yes makes has the code the pickup was asked for with. Before orders_promo_once, which checks it. */
create or replace function private.order_takes_job_code()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.promo_code is null and private.from_job(new.id) then
    new.promo_code := (select j.promo_code from public.jobs j where j.user_id = new.user_id and j.mode = 'on_demand' and j.order_id is null and j.state not in ('canceled', 'expired') order by j.created_at desc limit 1);
  end if;
  return new;
end;
$$;
drop trigger if exists orders_job_code on public.orders;
create trigger orders_job_code before insert on public.orders for each row execute function private.order_takes_job_code();
/* A pickup on its way has the code, so a scheduled one can't use it too. One we booked for them goes ahead without it. */
create or replace function private.order_code_held()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.promo_code is null or new.user_id is null or (tg_op = 'UPDATE' and new.promo_code is not distinct from old.promo_code) or private.from_job(new.id) or not private.job_has_code(new.user_id, new.promo_code) then return new; end if;
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then raise exception 'You already used that code.' using hint = 'promo_used'; end if;
  new.promo_code := null;
  return new;
end;
$$;
drop trigger if exists orders_promo_zheld on public.orders;
create trigger orders_promo_zheld before insert or update of promo_code on public.orders for each row execute function private.order_code_held();

/* A partner's code on store delivery. It takes a part of the delivery fee off, never the store's things or tax. */
create or replace function private.store_code(p_user uuid, p_code text, p_fee integer, p_lock boolean)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  c private.partner_codes;
  v_say text;
begin
  if p_lock then select * into c from private.partner_codes x where v_code in (x.code, x.priced) for update; else select * into c from private.partner_codes x where v_code in (x.code, x.priced); end if;
  v_say := case
    when c.code is null or not private.switch_on('partner_codes', p_user) or not c.active then 'That code isn''t valid.'
    when c.delivery_percent = 0 then 'That code is for laundry.'
    when c.ends_on < (now() at time zone 'America/Los_Angeles')::date then 'That code has ended.'
    when exists (select 1 from public.shop_orders o where o.user_id = p_user and o.promo_code = c.priced and o.state not in ('canceled', 'expired')) then 'You already used that code.'
    when c.first_only and exists (select 1 from public.shop_orders o where o.user_id = p_user and o.state not in ('canceled', 'expired')) then 'That code is for a first store order.'
    when c.max_uses <= private.code_uses(c.code, c.priced, null, null) then 'That code has been used up.' end;
  if v_say is not null then return jsonb_build_object('say', v_say); end if;
  return jsonb_build_object('priced', c.priced, 'code', c.code, 'off_cents', round(p_fee * c.delivery_percent / 100.0)::integer);
end;
$$;
create or replace function public.quote_same_day_with_code(p_user uuid, p_address uuid, p_items jsonb, p_bundle boolean, p_branches jsonb, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = public
as $$
declare
  q jsonb; c jsonb; v_off integer;
begin
  perform private.server_only();
  q := private.price_same_day(p_user, p_address, p_items, p_bundle, p_branches);
  c := private.store_code(p_user, p_code, (q ->> 'delivery_cents')::integer, false);
  if c ->> 'say' is not null then return q || jsonb_build_object('code_say', c ->> 'say'); end if;
  v_off := (c ->> 'off_cents')::integer;
  return q || jsonb_build_object('code', c ->> 'code', 'delivery_off_cents', v_off, 'delivery_cents', (q ->> 'delivery_cents')::integer - v_off, 'total_cents', (q ->> 'total_cents')::integer - v_off, 'hold_cents', (q ->> 'hold_cents')::integer - v_off);
end;
$$;
create or replace function public.open_same_day_order_with_code(p_user uuid, p_address uuid, p_items jsonb, p_seen_cents integer, p_request uuid, p_bundle boolean, p_branches jsonb, p_code text, p_door jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  c jsonb; r jsonb; v_off integer;
begin
  perform private.server_only();
  if exists (select 1 from public.shop_orders o where o.user_id = p_user and o.client_request_id = p_request) then return public.open_same_day_order(p_user, p_address, p_items, p_seen_cents, p_request, p_bundle, p_branches, p_door); end if;
  c := private.store_code(p_user, p_code, (private.price_same_day(p_user, p_address, p_items, p_bundle, p_branches) ->> 'delivery_cents')::integer, true);
  if c ->> 'say' is not null then raise exception '%', c ->> 'say' using errcode = 'P0001', hint = 'code'; end if;
  v_off := (c ->> 'off_cents')::integer;
  r := public.open_same_day_order(p_user, p_address, p_items, p_seen_cents + v_off, p_request, p_bundle, p_branches, p_door);
  -- Before anyone else can see it. What's held, charged, and shown on the receipt all come from the order.
  update public.shop_orders set delivery_cents = delivery_cents - v_off, delivery_off_cents = v_off, promo_code = c ->> 'priced' where id = (r ->> 'order_id')::uuid;
  update private.shop_payments set held_cents = held_cents - v_off where id = (r ->> 'payment_id')::uuid;
  return r || jsonb_build_object('held_cents', (r ->> 'held_cents')::integer - v_off);
end;
$$;

create or replace function public.make_code_with_delivery(p_code text, p_partner text, p_kind text, p_percent integer, p_cents integer, p_first_only boolean, p_max integer, p_ends date, p_delivery integer)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_delivery is null or p_delivery not between 0 and 100 then raise exception 'Take 0 to 100 percent off delivery.' using errcode = '22023', hint = 'said'; end if;
  perform public.make_partner_code(p_code, p_partner, p_kind, p_percent, p_cents, p_first_only, p_max, p_ends);
  update private.partner_codes set delivery_percent = p_delivery where code = upper(btrim(p_code));
end;
$$;

CREATE OR REPLACE FUNCTION public.partner_report()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object('on', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'partner_codes'), false),
    'codes', coalesce((select jsonb_agg(to_jsonb(q) order by q.active desc, q.made_at desc) from (
      select c.code, c.partner, c.kind, c.percent, c.cents, c.delivery_percent, c.first_only, c.max_uses, c.ends_on, c.active, c.paid_cents, c.made_at,
        case when not c.active then 'stopped' when c.ends_on < (now() at time zone 'America/Los_Angeles')::date then 'ended' when c.max_uses <= private.code_uses(c.code, c.priced, null, null) then 'full' else 'on' end as state,
        u.uses, u.paid, u.new_customers, u.off_cents, u.charged_cents, u.refunded_cents, u.unmatched, u.came_back, y.store_uses, y.store_paid, y.store_off_cents,
        case when u.new_customers > 0 then round((u.off_new_cents + c.paid_cents)::numeric / u.new_customers)::integer end as cost_each_cents
      from private.partner_codes c cross join lateral (
        select count(*) filter (where o.state not in ('canceled', 'expired'))::integer as store_uses, count(*) filter (where p.status = 'captured')::integer as store_paid, coalesce(sum(o.delivery_off_cents) filter (where p.status = 'captured'), 0)::integer as store_off_cents
        from public.shop_orders o left join private.shop_payments p on p.order_id = o.id where o.promo_code = c.priced) y cross join lateral (
        select count(*)::integer as uses, count(*) filter (where x.paid)::integer as paid, count(*) filter (where x.paid and x.first_order)::integer as new_customers,
          coalesce(sum(x.off) filter (where x.paid), 0)::integer as off_cents, coalesce(sum(x.off) filter (where x.paid and x.first_order), 0)::integer as off_new_cents,
          coalesce(sum(x.amount_cents) filter (where x.paid), 0)::integer as charged_cents, coalesce(sum(x.amount_refunded) filter (where x.paid), 0)::integer as refunded_cents,
          -- What Stripe took against what the code should have come to.
          count(*) filter (where x.paid and (x.owed is distinct from x.amount_cents or x.took is distinct from x.owed))::integer as unmatched,
          count(distinct x.user_id) filter (where x.paid and exists (select 1 from public.orders l where l.user_id = x.user_id and l.id <> x.order_id and l.paid and l.created_at > x.created_at))::integer as came_back
        -- A pickup now has its trip and night fees on top. A code never comes off those.
        from (select p.order_id, p.user_id, p.first_order, o.paid, o.amount_cents, o.amount_refunded, o.created_at, z.subtotal - z.off + coalesce(j.fees, 0) as owed, z.off,
              case when j.id is null then (select sum(y.amount_cents) from public.payments y where y.order_id = o.id and y.status = 'succeeded') else (select sum(h.captured_cents) from public.job_charges h where h.job_id = j.id) end as took
            from private.partner_uses p join public.orders o on o.id = p.order_id left join lateral (select x.id, x.trip_fee_cents + x.night_fee_cents as fees from public.jobs x where x.order_id = o.id and x.mode = 'on_demand' limit 1) j on true
              cross join lateral (select t.subtotal, case when c.cents is not null then least(c.cents, greatest(0, t.subtotal - 50)) else round(t.subtotal * c.percent / 100.0)::integer end as off from (select o.bag_count * private.bag_tier_cents(o.bag_count) as subtotal) t) z
            where p.code = c.code) x) u) q), '[]'));
end;
$function$;

/* What's on for this person, so a screen doesn't offer what won't work. */
create or replace function public.my_switches()
returns jsonb language sql stable security definer set search_path = public
as $$ select jsonb_object_agg(k, private.switch_on(k, auth.uid())) from unnest(array['partner_codes', 'order_help']) k $$;

-- ── Bags ───────────────────────────────────────────────────
/* A driver moves a bag by scanning it at its stop. Before this, the app's own request could say "picked up" with no scan. */
create or replace function private.keep_bag_facts()
returns trigger language plpgsql set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.id := old.id; new.created_at := old.created_at; new.custody_at := old.custody_at;
    if new.custody is distinct from old.custody and new.custody in ('picked_up', 'out_for_delivery', 'delivered') and not (public.is_washhq() or public.is_admin()) then raise exception 'Scan the bag at its stop.' using errcode = 'P0001', hint = 'said'; end if;
  end if;
  return new;
end;
$$;
/* Which clean bags a driver has put in the car, for which stop. The scan at the door is its own, so a swap shows in one place or the other. */
create table if not exists private.bag_loads (
  stop_id uuid not null references public.stops (id) on delete cascade,
  bag_id uuid not null references public.bags (id) on delete cascade,
  driver_id uuid not null,
  at timestamptz not null default now(),
  primary key (stop_id, bag_id)
);
alter table private.bag_loads enable row level security;
revoke all on table private.bag_loads from public, anon, authenticated;
create or replace function private.bags_loaded(p_stop uuid, p_driver uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select not exists (select 1 from public.stops s join public.bags b on b.order_id = s.order_id where s.id = p_stop and public.bag_custody_rank(b.custody) < 6 and not exists (select 1 from private.bag_loads l where l.stop_id = s.id and l.bag_id = b.id and l.driver_id = p_driver)) $$;
/* One clean bag into the car. The answer says which stop it's for. Scanning it again is fine. */
create or replace function public.load_bag(p_tag text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  b public.bags; s public.stops;
begin
  select * into b from public.bags x where upper(x.tag_id) = upper(btrim(p_tag));
  select * into s from public.stops x where x.order_id = b.order_id and x.kind = 'laundry_return' and x.assigned_driver_id = auth.uid() and x.status in ('pending', 'enroute') order by x.service_date limit 1;
  if s.id is null or not public.is_driver() then raise exception 'That bag isn''t on your route. Leave it at WashHQ.' using errcode = 'P0001', hint = 'said'; end if;
  if b.custody not in ('ready', 'out_for_delivery') then raise exception 'That bag isn''t clean yet. Ask WashHQ.' using errcode = 'P0001', hint = 'said'; end if;
  insert into private.bag_loads (stop_id, bag_id, driver_id) values (s.id, b.id, auth.uid()) on conflict (stop_id, bag_id) do update set driver_id = excluded.driver_id, at = case when bag_loads.driver_id = excluded.driver_id then bag_loads.at else now() end;
  return jsonb_build_object('stop_id', s.id, 'tag', b.tag_id, 'name', s.customer_name, 'seq', s.seq, 'loaded', (select count(*) from private.bag_loads l where l.stop_id = s.id and l.driver_id = auth.uid()), 'total', (select count(*) from public.bags x where x.order_id = s.order_id));
end;
$$;
create or replace function public.my_loads()
returns jsonb language sql stable security definer set search_path = public
as $$ select jsonb_build_object('on', private.switch_on('bag_checks', auth.uid()), 'loads', coalesce((select jsonb_agg(jsonb_build_object('stop_id', l.stop_id, 'tag', b.tag_id)) from private.bag_loads l join public.bags b on b.id = l.bag_id join public.stops s on s.id = l.stop_id where l.driver_id = auth.uid() and s.assigned_driver_id = auth.uid() and s.status in ('pending', 'enroute')), '[]')) $$;
/* A driver doesn't set off for a door without every bag that goes there. */
create or replace function private.return_needs_load()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') = 'authenticated' and new.assigned_driver_id = auth.uid() and private.switch_on('bag_checks', auth.uid()) and not private.bags_loaded(new.id, auth.uid()) then
    raise exception 'Scan every bag for this stop into your car first.' using errcode = 'P0001', hint = 'said';
  end if;
  return new;
end;
$$;
drop trigger if exists stops_b_loaded on public.stops;
create trigger stops_b_loaded before update of status on public.stops for each row when (new.kind = 'laundry_return' and old.status = 'pending' and new.status in ('enroute', 'completed')) execute function private.return_needs_load();

-- ── Help ───────────────────────────────────────────────────
alter table public.claims add column if not exists topic text;
alter table public.claims add column if not exists request_id uuid;
do $$ begin if not exists (select 1 from pg_constraint where conname = 'claims_topic_check') then alter table public.claims add constraint claims_topic_check check (topic in ('gate', 'laundry', 'concierge')); end if; end $$;
create unique index if not exists claims_request on public.claims (user_id, request_id) where request_id is not null;
-- A new gate code goes to the driver, and the war room sees it. Nobody has to answer an email about it.
drop trigger if exists claims_email on public.claims;
create trigger claims_email after insert on public.claims for each row when (new.topic is distinct from 'gate') execute function public.queue_report_email();

/* What someone can ask about this order, and what they asked before. Null when it isn't theirs. */
create or replace function public.order_help(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  o public.orders; x public.shop_orders;
begin
  if not private.switch_on('order_help', auth.uid()) then return jsonb_build_object('on', false); end if;
  select * into o from public.orders where id = p_id and user_id = auth.uid();
  if o.id is null then select * into x from public.shop_orders where id = p_id and user_id = auth.uid(); end if;
  if o.id is null and x.id is null then return jsonb_build_object('on', true, 'found', false); end if;
  return jsonb_build_object('on', true, 'found', true, 'store', x.id is not null, 'code', private.shop_code(p_id),
    'gate', exists (select 1 from public.stops s where (s.order_id = o.id or (s.shop_order_id = x.id and s.kind = 'retail_dropoff')) and s.status in ('pending', 'enroute')) or (x.id is not null and x.state = 'placed'),
    'items', x.id is not null and x.kind = 'same_day' and x.state = 'confirmed',
    'asked', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'topic', c.topic, 'text', c.details, 'at', c.created_at, 'answer', c.answer, 'done', c.status = 'resolved') order by c.created_at desc) from public.claims c where c.user_id = auth.uid() and c.topic is not null and (c.order_id = o.id or c.shop_order_id = x.id)), '[]'));
end;
$$;
/* A question that goes to the war room with its order. The same request again is the same question. */
create or replace function public.ask_order_help(p_id uuid, p_topic text, p_text text, p_request uuid)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_order uuid := (select o.id from public.orders o where o.id = p_id and o.user_id = auth.uid());
  v_shop uuid := (select o.id from public.shop_orders o where o.id = p_id and o.user_id = auth.uid());
  v_id uuid;
begin
  if not private.switch_on('order_help', auth.uid()) then raise exception 'This isn''t open yet. Call us.' using errcode = 'P0001', hint = 'said'; end if;
  if v_order is null and v_shop is null then raise exception 'That order isn''t on your account.' using errcode = '42501', hint = 'said'; end if;
  if p_topic is null or p_topic not in ('laundry', 'concierge') or p_request is null then raise exception 'Pick what it''s about.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p_text, ''))) not between 2 and 1000 then raise exception 'Tell us a little more.' using errcode = '22023', hint = 'said'; end if;
  select c.id into v_id from public.claims c where c.user_id = auth.uid() and c.request_id = p_request;
  if v_id is not null then return v_id; end if;
  insert into public.claims (user_id, order_id, shop_order_id, issue, details, topic, request_id) values (auth.uid(), v_order, v_shop, 'other', btrim(p_text), p_topic, p_request) returning id into v_id;
  perform private.tell(p.id, case p_topic when 'laundry' then 'A question about laundry' else 'A message for the concierge' end, private.shop_code(p_id) || ': ' || left(btrim(p_text), 120), '/room', 'help-' || v_id || '-' || p.id) from public.profiles p where p.is_admin;
  return v_id;
end;
$$;
/* A new gate code for this order only. Every stop still to come gets it, and a driver who has one hears. The code itself is only on the stop. */
create or replace function public.change_order_gate(p_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_code text := btrim(regexp_replace(coalesce(p_code, ''), '\s+', ' ', 'g'));
  v_order uuid := (select o.id from public.orders o where o.id = p_id and o.user_id = auth.uid());
  v_shop uuid := (select o.id from public.shop_orders o where o.id = p_id and o.user_id = auth.uid() and o.state in ('placed', 'confirmed'));
  v_n integer; v_drivers uuid[];
begin
  if not private.switch_on('order_help', auth.uid()) then raise exception 'This isn''t open yet. Call us.' using errcode = 'P0001', hint = 'said'; end if;
  if v_order is null and v_shop is null then raise exception 'That order isn''t on your account.' using errcode = '42501', hint = 'said'; end if;
  if length(v_code) not between 1 and 40 then raise exception 'Type the new code.' using errcode = '22023', hint = 'said'; end if;
  with changed as (
    update public.stops s set notes = nullif(concat_ws(E'\n', nullif(btrim(regexp_replace(coalesce(s.notes, ''), '(^|\n)Gate code [^\n]*', '', 'g'), E'\n '), ''), 'Gate code ' || v_code), '')
    where (s.order_id = v_order or (s.shop_order_id = v_shop and s.kind = 'retail_dropoff')) and s.status in ('pending', 'enroute') returning s.assigned_driver_id)
  select count(*), array_agg(distinct assigned_driver_id) filter (where assigned_driver_id is not null) into v_n, v_drivers from changed;
  if v_shop is not null and exists (select 1 from public.shop_orders o where o.id = v_shop and (o.state = 'placed' or v_n > 0)) then update public.shop_orders set gate_code = v_code where id = v_shop; v_n := v_n + 1; end if;
  if v_n = 0 then raise exception 'There''s no driver still to come for this order. Call us.' using errcode = 'P0001', hint = 'said'; end if;
  insert into public.claims (user_id, order_id, shop_order_id, issue, details, topic, request_id) values (auth.uid(), v_order, v_shop, 'other', 'Changed the gate code. It''s on the stop.', 'gate', gen_random_uuid());
  update public.claims set status = 'resolved', resolved_at = now() where user_id = auth.uid() and topic = 'gate' and status <> 'resolved' and (order_id = v_order or shop_order_id = v_shop);
  perform private.tell(d, 'A new gate code', 'It''s on the stop.', '/manifest', 'gate-' || p_id || '-' || d || '-' || extract(epoch from clock_timestamp())::bigint) from unnest(v_drivers) d;
end;
$$;
/* We answer from the war room, and it goes to their phone. */
create or replace function public.answer_order_help(p_claim uuid, p_text text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  c public.claims;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_text, ''))) not between 2 and 300 then raise exception 'Write an answer, up to 300 letters.' using errcode = '22023', hint = 'said'; end if;
  update public.claims set answer = btrim(p_text), status = 'resolved', resolved_at = now() where id = p_claim and topic in ('laundry', 'concierge') and answer is null returning * into c;
  if c.id is null then raise exception 'Someone already answered this one.' using errcode = 'P0001', hint = 'said'; end if;
  perform private.tell(c.user_id, 'We answered your question', btrim(p_text), '/help/' || coalesce(c.order_id, c.shop_order_id), 'help-answer-' || c.id);
end;
$$;
/* What we'd look up before answering, for each open report. No gate code: whoever needs it has the stop. */
create or replace function public.room_context()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if not private.switch_on('order_help', auth.uid()) then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'topic', c.topic, 'code', private.shop_code(coalesce(c.order_id, c.shop_order_id)), 'store', c.shop_order_id is not null, 'stage', coalesce(o.stage::text, x.delivery, x.state), 'bags', o.bag_count,
      'address', coalesce(a.line1 || ', ' || a.zip, x.line1 || ', ' || x.zip), 'orders', (select count(*) from public.orders n where n.user_id = c.user_id) + (select count(*) from public.shop_orders n where n.user_id = c.user_id and n.state = 'confirmed'),
      'stops', coalesce((select jsonb_agg(jsonb_build_object('kind', s.kind, 'status', s.status, 'date', s.service_date, 'driver', d.full_name, 'at', s.completed_at) order by s.service_date, s.seq) from public.stops s left join public.profiles d on d.id = s.assigned_driver_id where s.order_id = c.order_id or s.shop_order_id = c.shop_order_id), '[]')))
    from public.claims c left join public.orders o on o.id = c.order_id left join public.addresses a on a.id = o.address_id left join public.shop_orders x on x.id = c.shop_order_id
    where c.status <> 'resolved' and coalesce(c.order_id, c.shop_order_id) is not null), '[]');
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.job_has_code(uuid, text)', 'private.from_job(uuid)', 'private.partner_code_check(text, uuid, uuid, boolean)', 'private.code_uses(text, text, uuid, uuid)', 'private.pickup_code(uuid, text, boolean)', 'private.order_takes_job_code()', 'private.order_code_held()', 'private.store_code(uuid, text, integer, boolean)', 'private.keep_bag_facts()', 'private.bags_loaded(uuid, uuid)', 'private.return_needs_load()',
    'public.check_pickup_code(uuid, text)', 'public.open_job_with_code(uuid, uuid, integer, integer, integer, uuid, text, text, text, text)', 'public.quote_same_day_with_code(uuid, uuid, jsonb, boolean, jsonb, text)', 'public.open_same_day_order_with_code(uuid, uuid, jsonb, integer, uuid, boolean, jsonb, text, jsonb)',
    'public.make_code_with_delivery(text, text, text, integer, integer, boolean, integer, date, integer)', 'public.my_switches()', 'public.load_bag(text)', 'public.my_loads()', 'public.order_help(uuid)', 'public.ask_order_help(uuid, text, text, uuid)', 'public.change_order_gate(uuid, text)', 'public.answer_order_help(uuid, text)', 'public.room_context()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;
grant execute on function public.check_pickup_code(uuid, text), public.open_job_with_code(uuid, uuid, integer, integer, integer, uuid, text, text, text, text), public.quote_same_day_with_code(uuid, uuid, jsonb, boolean, jsonb, text), public.open_same_day_order_with_code(uuid, uuid, jsonb, integer, uuid, boolean, jsonb, text, jsonb) to service_role;
grant execute on function public.make_code_with_delivery(text, text, text, integer, integer, boolean, integer, date, integer), public.my_switches(), public.load_bag(text), public.my_loads(), public.order_help(uuid), public.ask_order_help(uuid, text, text, uuid), public.change_order_gate(uuid, text), public.answer_order_help(uuid, text), public.room_context() to authenticated;
