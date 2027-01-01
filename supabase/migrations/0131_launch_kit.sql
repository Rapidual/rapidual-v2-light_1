-- 0131: Ready for App Store review, and codes for the buildings we partner with.
--
-- * Deleting an account now also ends weekly pickups and closes the record of what they agreed to, waits for a pickup or a hold
--   that's still open, and waits for a driver who has someone's bags. It clears four places a name or a note was left behind.
--   What the law has us keep stays: amounts, tax, Stripe ids, driver pay, and accident reports. None of it is new to keep.
-- * Admin makes a code for a building, a concierge, or a campaign: a percent or an amount off the bags, for first pickups only or
--   not, with a limit and a last day. The word a customer types is stored on the order as a code with its terms in it, like
--   P15-COAST. The card charge, the receipt, and every refund already price an order from its code, so they can't disagree.
-- * A switch for Apple Pay. A build also has to be made with it.
-- Off: app_settings 'partner_codes' and 'apple_pay'. The deletion part has no switch, because the old way left things behind.

insert into public.app_settings (key, value) values ('partner_codes', '{"enabled": false, "testers": []}'::jsonb), ('apple_pay', '{"enabled": false, "testers": []}'::jsonb) on conflict (key) do nothing;

create or replace function public.apple_pay()
returns boolean language sql stable security definer set search_path = public
as $$ select auth.uid() is not null and private.switch_on('apple_pay', auth.uid()) $$;
revoke all on function public.apple_pay() from public, anon;
grant execute on function public.apple_pay() to authenticated;

-- ── Deleting an account ────────────────────────────────────
/* On the way to someone, or carrying their bags or their order. A stop they only have listed can go to another driver. */
create or replace function private.driver_mid_route(p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.stops s where s.assigned_driver_id = p_user and (s.status = 'enroute' or (s.status = 'pending' and s.accepted_at is not null)))
    or exists (select 1 from public.jobs j where j.driver_id = p_user and j.mode = 'on_demand' and j.state in ('accepted', 'en_route', 'arrived', 'picked_up', 'out_for_delivery'))
    or exists (select 1 from public.stops s join public.orders o on o.id = s.order_id where s.assigned_driver_id = p_user and s.kind = 'laundry_pickup' and s.status = 'completed' and o.stage = 'picked_up')
$$;
/* The screen asks before it says anything: what's in the way, and what ends with the account. */
create or replace function public.account_closing()
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'on_demand', (select j.order_id from public.jobs j where j.user_id = auth.uid() and j.mode = 'on_demand' and j.state not in ('delivered', 'canceled', 'expired', 'no_driver') order by j.created_at desc limit 1),
    'open_job', exists (select 1 from public.jobs j where j.user_id = auth.uid() and j.mode = 'on_demand' and j.state not in ('delivered', 'canceled', 'expired', 'no_driver')),
    'hold', exists (select 1 from public.job_charges c join public.jobs j on j.id = c.job_id where j.user_id = auth.uid() and c.status = 'held'),
    'driving', private.driver_mid_route(auth.uid()),
    'weekly', exists (select 1 from public.autopilots a where a.user_id = auth.uid() and a.active),
    'credit_cents', coalesce((select sum(c.cents) from public.customer_credits c where c.user_id = auth.uid() and not exists (select 1 from public.orders o where o.user_id = c.user_id and o.promo_code = c.code)), 0),
    'driver', exists (select 1 from private.driver_ledger l where l.driver_id = auth.uid()))
  where auth.uid() is not null
$$;
revoke all on function public.account_closing() from public, anon;
grant execute on function public.account_closing() to authenticated;

alter table private.autopilot_agreements drop constraint if exists autopilot_agreements_ended_by_check;
alter table private.autopilot_agreements add constraint autopilot_agreements_ended_by_check check (ended_by in ('stopped', 'changed', 'deleted'));
create or replace function private.is_staff_id(p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles p where p.id = p_user and (p.is_admin or p.is_driver or p.is_washhq)) $$;
/* The places that kept a name or a note after the rest was cleared. Runs while the orders still say whose they were. */
create or replace function private.forget_more(p_user uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_name text := (select btrim(p.full_name) from public.profiles p where p.id = p_user);
  v_like text;
begin
  -- Nothing is booked or charged again. The words they agreed to stay, with the day it ended.
  update public.autopilots set active = false, paused_until = null, price_next = null, price_from = null, updated_at = now() where user_id = p_user and active;
  update private.autopilot_agreements set ended_at = now(), ended_by = 'deleted' where user_id = p_user and ended_at is null;
  update public.ops_alerts a set customer_name = 'Customer', details = 'The customer deleted their account.'
    where a.order_id in (select id from public.orders where user_id = p_user) or a.shop_order_id in (select id from public.shop_orders where user_id = p_user) or a.retail_order_id in (select id from public.retail_orders where user_id = p_user);
  update public.shop_orders set rating_note = null where user_id = p_user and rating_note is not null;
  update public.shop_order_stores s set rating_note = null, pickup_name = null where (s.rating_note is not null or s.pickup_name is not null) and s.order_id in (select id from public.shop_orders where user_id = p_user);
  update public.plant_flags f set note = null where f.note is not null and f.order_id in (select id from public.orders where user_id = p_user);
  update public.push_dispatches d set body = 'Removed', title = 'Removed', facts = null where d.user_id = p_user;
  -- Stops they were only listed on go back to dispatch.
  update public.stops set assigned_driver_id = null where assigned_driver_id = p_user and status = 'pending' and accepted_at is null;
  -- Messages to our own staff say people's names. A customer's messages are about themselves. Only a first and a last name, so nobody's "Will" or "May" goes from a sentence.
  if v_name is null or v_name !~ '\S\s+\S' then return; end if;
  v_like := '\m' || regexp_replace(v_name, '([\.\^\$\*\+\?\(\)\[\]\{\}\|\\])', '\\\1', 'g') || '\M';
  update public.notifications set title = regexp_replace(title, v_like, 'Someone', 'g'), body = regexp_replace(body, v_like, 'Someone', 'g') where user_id <> p_user and private.is_staff_id(user_id) and (title ~ v_like or body ~ v_like);
  update public.push_dispatches set title = regexp_replace(title, v_like, 'Someone', 'g'), body = regexp_replace(body, v_like, 'Someone', 'g') where user_id <> p_user and private.is_staff_id(user_id) and (coalesce(title, '') ~ v_like or coalesce(body, '') ~ v_like);
  update private.order_refunds r set note = regexp_replace(r.note, v_like, 'Someone', 'g') where r.note ~ v_like;
  update private.shop_refunds r set note = regexp_replace(r.note, v_like, 'Someone', 'g') where r.note ~ v_like;
end;
$$;
CREATE OR REPLACE FUNCTION public.purge_customer_name(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_name text;
  v_pattern text;
begin
  if p_user is null then
    return;
  end if;
  perform private.forget_more(p_user);
  select btrim(full_name) into v_name from public.profiles where id = p_user;
  if v_name is null or v_name = '' or v_name ~ '["\\]' then
    return;
  end if;
  v_pattern := '\m' || regexp_replace(v_name, '([\.\^\$\*\+\?\(\)\[\]\{\}\|\\])', '\\\1', 'g') || '\M';

  update public.notifications
  set
    title = case when btrim(title) = v_name then 'Customer' else regexp_replace(title, v_pattern, 'Customer', 'g') end,
    body = case when btrim(body) = v_name then 'Customer' else regexp_replace(body, v_pattern, 'Customer', 'g') end
  where user_id = p_user
    and (title ~ v_pattern or body ~ v_pattern);

  if to_regclass('public.push_dispatches') is null then
    return;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'push_dispatches' and column_name = 'facts'
  ) then
    execute $sql$
      update public.push_dispatches
      set
        title = case when btrim(title) = $1 then 'Customer' else regexp_replace(title, $2, 'Customer', 'g') end,
        body = case when btrim(body) = $1 then 'Customer' else regexp_replace(body, $2, 'Customer', 'g') end,
        facts = case
          when facts is null then null
          else regexp_replace(facts::text, $2, 'Customer', 'g')::jsonb
        end
      where user_id = $3
        and (
          coalesce(title, '') ~ $2
          or coalesce(body, '') ~ $2
          or coalesce(facts::text, '') ~ $2
        )
    $sql$ using v_name, v_pattern, p_user;
  else
    execute $sql$
      update public.push_dispatches
      set
        title = case when btrim(title) = $1 then 'Customer' else regexp_replace(title, $2, 'Customer', 'g') end,
        body = case when btrim(body) = $1 then 'Customer' else regexp_replace(body, $2, 'Customer', 'g') end
      where user_id = $3
        and (coalesce(title, '') ~ $2 or coalesce(body, '') ~ $2)
    $sql$ using v_name, v_pattern, p_user;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.account_deletion_block_reason(p_user uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_user is null then
    return 'We''ll finish returning your bags first';
  end if;

  if exists (
    select 1 from public.orders
    where user_id = p_user
      and (
        stage::text not in ('delivered', 'canceled')
        or (
          stage::text = 'delivered'
          and paid is distinct from true
          and payment_status in (
            'unpaid', 'method_saved', 'charging', 'failed', 'payment_needed', 'authentication_required'
          )
        )
      )
  ) or exists (
    select 1 from public.retail_orders
    where user_id = p_user
      and status not in ('delivered', 'canceled')
  ) or private.shop_order_open(p_user)
    -- A store order that isn't at the door yet, whatever its payment says. 0104 asks this too, and the stricter rule wins.
    or exists (select 1 from public.shop_orders o where o.user_id = p_user and o.state in ('placing', 'placed', 'confirmed') and coalesce(o.delivery, '') not in ('delivered', 'closed'))
    -- A "Pick up now" in progress, or money still held for one.
    or exists (select 1 from public.jobs j where j.user_id = p_user and j.mode = 'on_demand' and j.state not in ('delivered', 'canceled', 'expired', 'no_driver'))
    or exists (select 1 from public.job_charges c join public.jobs j on j.id = c.job_id where j.user_id = p_user and c.status = 'held')
    -- A driver with someone's bags, or on the way to them.
    or private.driver_mid_route(p_user) then
    return 'We''ll finish returning your bags first';
  end if;

  return null;
end;
$function$;

-- ── Partner codes ──────────────────────────────────────────
create table if not exists private.partner_codes (
  code text primary key check (code ~ '^[A-Z0-9]{3,16}$' and code !~ '^CR[0-9]' and code not in ('WELCOME15', 'RAPID15', 'FREEDEL')),
  percent integer check (percent between 5 and 50),
  cents integer check (cents between 100 and 2500),
  partner text not null check (length(btrim(partner)) between 2 and 80),
  kind text not null check (kind in ('building', 'concierge', 'business', 'campaign')),
  first_only boolean not null default true,
  max_uses integer check (max_uses between 1 and 100000),
  ends_on date,
  active boolean not null default true,
  -- What we pay them, outside the app, for sending people. Counted in the cost of each new customer.
  paid_cents integer not null default 0 check (paid_cents between 0 and 10000000),
  made_by uuid, made_at timestamptz not null default now(), changed_by uuid, changed_at timestamptz,
  priced text generated always as (case when percent is not null then 'P' || lpad(percent::text, 2, '0') else 'D' || lpad(cents::text, 4, '0') end || '-' || code) stored unique,
  check ((percent is null) <> (cents is null))
);
comment on table private.partner_codes is 'Codes Admin makes. The amount never changes once made: stop it and make another. 0131.';
/* One row for each order that used one. It outlives the customer's account, with nobody's name on it. A canceled pickup is deleted, and gives its use back. */
create table if not exists private.partner_uses (
  order_id uuid primary key references public.orders (id) on delete cascade,
  code text not null references private.partner_codes (code),
  user_id uuid references auth.users (id) on delete set null,
  first_order boolean not null,
  at timestamptz not null default now()
);
create index if not exists partner_uses_code on private.partner_uses (code);
create index if not exists partner_uses_user on private.partner_uses (user_id);
alter table private.partner_codes enable row level security;
alter table private.partner_uses enable row level security;
revoke all on table private.partner_codes, private.partner_uses from public, anon, authenticated;

/* What a stored code takes off, from the code alone. packages/utils/src/billing.ts reads it the same way. */
create or replace function private.partner_percent(p_code text)
returns integer language sql immutable set search_path = public
as $$ select case when p_code ~ '^P[0-9]{2}-[A-Z0-9]{3,16}$' and substring(p_code from 2 for 2)::integer between 5 and 50 then substring(p_code from 2 for 2)::integer end $$;
create or replace function private.partner_off_cents(p_code text)
returns integer language sql immutable set search_path = public
as $$ select case when p_code ~ '^D[0-9]{4}-[A-Z0-9]{3,16}$' and substring(p_code from 2 for 4)::integer between 100 and 2500 then substring(p_code from 2 for 4)::integer end $$;

/* {} when it isn't one of these. Otherwise its priced code, or why it can't be used. p_lock holds the row, so two people can't both take the last use. */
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
  -- Nobody can write terms of their own. Off, one of these is just a code we don't know.
  if c.code is null or not private.switch_on('partner_codes', p_user) then return case when v_priced then jsonb_build_object('say', 'That code isn''t valid.') else '{}' end; end if;
  v_say := case
    when not c.active then 'That code isn''t valid.'
    when c.ends_on < (now() at time zone 'America/Los_Angeles')::date then 'That code has ended.'
    when exists (select 1 from public.orders o where o.user_id = p_user and o.id is distinct from p_order and o.promo_code = c.priced) then 'You already used that code.'
    when c.first_only and exists (select 1 from public.orders o where o.user_id = p_user and o.id is distinct from p_order) then 'That code is for a first pickup.'
    when c.max_uses <= (select count(*) from private.partner_uses u where u.code = c.code and u.order_id is distinct from p_order) then 'That code has been used up.' end;
  return jsonb_strip_nulls(jsonb_build_object('code', c.code, 'priced', c.priced, 'say', v_say));
end;
$$;
/* What quote-laundry asks, as the customer. It never says whose code it is. */
create or replace function public.check_partner_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return private.partner_code_check(p_code, auth.uid(), null);
end;
$$;
revoke all on function public.check_partner_code(text) from public, anon;
grant execute on function public.check_partner_code(text) to authenticated;
CREATE OR REPLACE FUNCTION public.enforce_promo_once()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_why jsonb;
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

  -- A partner's code. The word they typed becomes the code with its terms in it, so whoever prices it later gets the same answer.
  v_why := private.partner_code_check(new.promo_code, new.user_id, new.id, true);
  if v_why ->> 'say' is not null then raise exception '%', v_why ->> 'say' using errcode = 'P0001', hint = 'said'; end if;
  new.promo_code := coalesce(v_why ->> 'priced', new.promo_code);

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
$function$;

CREATE OR REPLACE FUNCTION public.quote_laundry_charge(p_bags integer, p_promo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  n integer := greatest(0, coalesce(p_bags, 0));
  tier integer := case when n > 0 then private.bag_tier_cents(n) else 0 end;
  subtotal integer := case when n > 0 then n * tier else 0 end;
  code text := nullif(upper(btrim(coalesce(p_promo, ''))), '');
  credit integer;
  discount integer := 0;
  kept text := null;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry quotes are service-role only' using errcode = '42501';
  end if;
  credit := coalesce(private.laundry_credit_cents(code), private.partner_off_cents(code));
  if credit is not null then
    discount := least(credit, greatest(0, subtotal - 50));
    kept := code;
  elsif private.partner_percent(code) is not null then
    discount := round(subtotal * private.partner_percent(code) / 100.0);
    kept := code;
  elsif code = 'WELCOME15' or code = 'RAPID15' then
    discount := round(subtotal * 15 / 100.0);
    kept := code;
  elsif code = 'FREEDEL' then
    discount := least(subtotal, 500);
    kept := code;
  end if;
  return jsonb_build_object(
    'bags', n,
    'tier_cents', tier,
    'subtotal_cents', subtotal,
    'discount_cents', discount,
    'amount_cents', subtotal - discount,
    'promo_code', kept
  );
end;
$function$;

create or replace function private.note_partner_use()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_code text := (select c.code from private.partner_codes c where c.priced = new.promo_code);
begin
  if tg_op = 'UPDATE' then
    if new.promo_code is not distinct from old.promo_code then return null; end if;
    -- An account being deleted clears its orders. The use still happened.
    if new.user_id is null then return null; end if;
    delete from private.partner_uses where order_id = new.id;
  end if;
  if v_code is not null and new.user_id is not null then
    insert into private.partner_uses (order_id, code, user_id, first_order)
      values (new.id, v_code, new.user_id, not exists (select 1 from public.orders o where o.user_id = new.user_id and o.id <> new.id)) on conflict (order_id) do nothing;
  end if;
  return null;
end;
$$;
drop trigger if exists orders_partner_use on public.orders;
create trigger orders_partner_use after insert or update of promo_code on public.orders for each row execute function private.note_partner_use();

create or replace function public.make_partner_code(p_code text, p_partner text, p_kind text, p_percent integer, p_cents integer, p_first_only boolean, p_max integer, p_ends date)
returns text language plpgsql security definer set search_path = public
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if v_code !~ '^[A-Z0-9]{3,16}$' then raise exception 'Use 3 to 16 letters and numbers.' using errcode = '22023', hint = 'said'; end if;
  if v_code ~ '^CR[0-9]' or v_code in ('WELCOME15', 'RAPID15', 'FREEDEL') or exists (select 1 from private.partner_codes c where c.code = v_code) or exists (select 1 from public.referral_codes r where upper(r.code) = v_code) then raise exception 'That code is taken. Pick another.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p_partner, ''))) not between 2 and 80 then raise exception 'Say who it''s for.' using errcode = '22023', hint = 'said'; end if;
  if (p_percent is null) = (p_cents is null) then raise exception 'Pick a percent or an amount.' using errcode = '22023', hint = 'said'; end if;
  if p_percent not between 5 and 50 then raise exception 'Use 5 to 50 percent.' using errcode = '22023', hint = 'said'; end if;
  if p_cents not between 100 and 2500 then raise exception 'Use $1 to $25.' using errcode = '22023', hint = 'said'; end if;
  if p_max not between 1 and 100000 then raise exception 'Check the limit.' using errcode = '22023', hint = 'said'; end if;
  if p_ends < (now() at time zone 'America/Los_Angeles')::date then raise exception 'That day is over. Pick a later one.' using errcode = '22023', hint = 'said'; end if;
  insert into private.partner_codes (code, partner, kind, percent, cents, first_only, max_uses, ends_on, made_by) values (v_code, btrim(p_partner), p_kind, p_percent, p_cents, coalesce(p_first_only, true), p_max, p_ends, auth.uid());
  return v_code;
end;
$$;
/* Everything but the amount. Someone may have been told it. */
create or replace function public.change_partner_code(p_code text, p_active boolean, p_max integer, p_ends date, p_paid_cents integer)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_max not between 1 and 100000 then raise exception 'Check the limit.' using errcode = '22023', hint = 'said'; end if;
  if coalesce(p_paid_cents, 0) not between 0 and 10000000 then raise exception 'Check what we paid them.' using errcode = '22023', hint = 'said'; end if;
  update private.partner_codes set active = coalesce(p_active, active), max_uses = p_max, ends_on = p_ends, paid_cents = coalesce(p_paid_cents, 0), changed_by = auth.uid(), changed_at = now() where code = p_code;
  if not found then raise exception 'That code is gone.' using errcode = '22023', hint = 'said'; end if;
end;
$$;
/* Each code: who came, what it took off, and what each new customer cost. Only from orders that were counted and paid. */
create or replace function public.partner_report()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object('on', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'partner_codes'), false),
    'codes', coalesce((select jsonb_agg(to_jsonb(q) order by q.active desc, q.made_at desc) from (
      select c.code, c.partner, c.kind, c.percent, c.cents, c.first_only, c.max_uses, c.ends_on, c.active, c.paid_cents, c.made_at,
        case when not c.active then 'stopped' when c.ends_on < (now() at time zone 'America/Los_Angeles')::date then 'ended' when c.max_uses <= u.uses then 'full' else 'on' end as state,
        u.uses, u.paid, u.new_customers, u.off_cents, u.charged_cents, u.refunded_cents, u.unmatched, u.came_back,
        case when u.new_customers > 0 then round((u.off_new_cents + c.paid_cents)::numeric / u.new_customers)::integer end as cost_each_cents
      from private.partner_codes c cross join lateral (
        select count(*)::integer as uses, count(*) filter (where x.paid)::integer as paid, count(*) filter (where x.paid and x.first_order)::integer as new_customers,
          coalesce(sum(x.off) filter (where x.paid), 0)::integer as off_cents, coalesce(sum(x.off) filter (where x.paid and x.first_order), 0)::integer as off_new_cents,
          coalesce(sum(x.amount_cents) filter (where x.paid), 0)::integer as charged_cents, coalesce(sum(x.amount_refunded) filter (where x.paid), 0)::integer as refunded_cents,
          -- What Stripe took against what the code should have come to.
          count(*) filter (where x.paid and (x.owed is distinct from x.amount_cents or x.took is distinct from x.owed))::integer as unmatched,
          count(distinct x.user_id) filter (where x.paid and exists (select 1 from public.orders l where l.user_id = x.user_id and l.id <> x.order_id and l.paid and l.created_at > x.created_at))::integer as came_back
        from (select p.order_id, p.user_id, p.first_order, o.paid, o.amount_cents, o.amount_refunded, o.created_at, z.subtotal - z.off as owed, z.off,
              (select sum(y.amount_cents) from public.payments y where y.order_id = o.id and y.status = 'succeeded') as took
            from private.partner_uses p join public.orders o on o.id = p.order_id
              cross join lateral (select t.subtotal, case when c.cents is not null then least(c.cents, greatest(0, t.subtotal - 50)) else round(t.subtotal * c.percent / 100.0)::integer end as off from (select o.bag_count * private.bag_tier_cents(o.bag_count) as subtotal) t) z
            where p.code = c.code) x) u) q), '[]'));
end;
$$;
revoke all on function public.make_partner_code(text, text, text, integer, integer, boolean, integer, date), public.change_partner_code(text, boolean, integer, date, integer), public.partner_report() from public, anon;
grant execute on function public.make_partner_code(text, text, text, integer, integer, boolean, integer, date), public.change_partner_code(text, boolean, integer, date, integer), public.partner_report() to authenticated;
revoke all on function private.driver_mid_route(uuid), private.is_staff_id(uuid), private.forget_more(uuid), private.partner_percent(text), private.partner_off_cents(text), private.partner_code_check(text, uuid, uuid, boolean), private.note_partner_use() from public, anon, authenticated;
