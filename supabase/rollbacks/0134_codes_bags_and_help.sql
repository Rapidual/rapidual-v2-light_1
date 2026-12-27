-- Undoes 0134. Codes work on scheduled pickups only again, and a bag can be moved without a scan.
drop trigger if exists stops_b_loaded on public.stops;
drop trigger if exists orders_job_code on public.orders;
drop trigger if exists orders_promo_zheld on public.orders;
drop trigger if exists claims_email on public.claims;
drop function if exists public.room_context(), public.answer_order_help(uuid, text), public.change_order_gate(uuid, text), public.ask_order_help(uuid, text, text, uuid), public.order_help(uuid), private.return_needs_load(), public.my_switches(), public.my_loads(), public.load_bag(text), private.bags_loaded(uuid, uuid),
  public.make_code_with_delivery(text, text, text, integer, integer, boolean, integer, date, integer), public.open_same_day_order_with_code(uuid, uuid, jsonb, integer, uuid, boolean, jsonb, text, jsonb), public.quote_same_day_with_code(uuid, uuid, jsonb, boolean, jsonb, text), private.store_code(uuid, text, integer, boolean),
  private.order_code_held(), private.order_takes_job_code(), public.open_job_with_code(uuid, uuid, integer, integer, integer, uuid, text, text, text, text), public.check_pickup_code(uuid, text), private.pickup_code(uuid, text, boolean);
drop table if exists private.bag_loads;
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
create or replace function private.keep_bag_facts()
returns trigger language plpgsql set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then new.id := old.id; new.created_at := old.created_at; new.custody_at := old.custody_at; end if;
  return new;
end;
$$;
do $$ begin if to_regprocedure('public.queue_report_email()') is not null then create trigger claims_email after insert on public.claims for each row execute function public.queue_report_email(); end if; end $$;
drop function if exists private.code_uses(text, text, uuid, uuid), private.job_has_code(uuid, text), private.from_job(uuid);
drop index if exists public.claims_request;
alter table public.claims drop column if exists topic, drop column if exists request_id;
alter table public.jobs drop column if exists promo_code;
alter table public.shop_orders drop column if exists promo_code, drop column if exists delivery_off_cents;
alter table private.partner_codes drop column if exists delivery_percent;
delete from public.app_settings where key in ('bag_checks', 'order_help');
