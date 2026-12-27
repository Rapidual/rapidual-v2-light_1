-- Undoes 0131. An order that used a partner's code keeps the price it was charged. Its code no longer means anything, so it's cleared
-- from pickups that aren't counted yet, and they pay the ladder price. Don't undo this with codes in use. Names already cleared stay cleared.
drop trigger if exists orders_partner_use on public.orders;
CREATE OR REPLACE FUNCTION public.enforce_promo_once()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

update public.orders set promo_code = null where counted_at is null and promo_code ~ '^(P[0-9]{2}|D[0-9]{4})-';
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
  credit := private.laundry_credit_cents(code);
  if credit is not null then
    discount := least(credit, greatest(0, subtotal - 50));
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

-- As 0104 left it.
create or replace function public.account_deletion_block_reason(p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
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
  ) or private.shop_order_open(p_user) or exists (
    select 1 from public.shop_orders
    where user_id = p_user
      and state in ('placing', 'placed', 'confirmed')
      and coalesce(delivery, '') not in ('delivered', 'closed')
  ) or exists (
    select 1 from public.jobs
    where user_id = p_user
      and mode = 'on_demand'
      and state::text not in ('delivered', 'canceled', 'expired')
  ) then
    return 'We''ll finish returning your bags first';
  end if;

  return null;
end;
$$;

drop function if exists public.partner_report(), public.change_partner_code(text, boolean, integer, date, integer), public.make_partner_code(text, text, text, integer, integer, boolean, integer, date), public.check_partner_code(text), public.account_closing(), public.apple_pay(),
  private.note_partner_use(), private.partner_code_check(text, uuid, uuid, boolean), private.partner_off_cents(text), private.partner_percent(text), private.forget_more(uuid), private.is_staff_id(uuid), private.driver_mid_route(uuid);
update private.autopilot_agreements set ended_by = 'stopped' where ended_by = 'deleted';
alter table private.autopilot_agreements drop constraint if exists autopilot_agreements_ended_by_check;
alter table private.autopilot_agreements add constraint autopilot_agreements_ended_by_check check (ended_by in ('stopped', 'changed'));
drop table if exists private.partner_uses, private.partner_codes;
delete from public.app_settings where key in ('partner_codes', 'apple_pay');
