drop trigger if exists care_refunded on private.order_refunds;
drop function if exists public.count_rewash(uuid, integer), public.rewash_notes(), private.care_refunded(), public.decline_care(uuid, text), public.pay_damage_by_hand(uuid, text), public.decide_damage(uuid, integer), public.care_case(uuid),
  public.claim_damage(uuid, text, integer, text, text), public.ask_refund(uuid, text, text), public.book_rewash(uuid, timestamptz, integer, text, text), private.care_order(uuid), public.care_options(uuid);

do $$
declare
  v_def text := pg_get_functiondef('public.start_order_refund(uuid, integer, text, text, uuid, uuid)'::regprocedure);
begin
  execute replace(v_def, 'private.damage_paid(p_order) > 10000', 'coalesce((select sum(f.amount_cents) from private.order_refunds f where f.order_id = p_order and f.reason = ''damage'' and f.status <> ''failed''), 0) > 10000');
end;
$$;
drop function if exists private.damage_paid(uuid), private.home_at(uuid);

-- What people asked stays, as the ordinary report it also is.
drop trigger if exists claims_care_through_server on public.claims;
drop function if exists private.care_through_server();
drop index if exists public.claims_one_ask;
alter table public.claims drop column if exists wants, drop column if exists item, drop column if exists asked_cents, drop column if exists decided_cents, drop column if exists by_hand_cents, drop column if exists by_hand_how, drop column if exists answer;

drop trigger if exists orders_keep_rewash_of on public.orders;
drop function if exists private.keep_rewash_of();
drop index if exists public.orders_one_rewash;
alter table public.orders drop column if exists rewash_of;

drop function if exists public.laundry_care(), private.care(text);
delete from public.app_settings where key = 'laundry_care';
