-- Rollback for supabase/migrations/0012_driver_tips.sql.
-- Not applied by supabase db reset. Run by hand to reverse that migration.
--
-- Restores protect_order_payment_fields from migration 0004, then drops the
-- charged-tip view, the earnings functions, and tip_charged_at.
-- Does not touch create_laundry_custody or create_retail_stops (owned by 0020).

begin;

create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
begin
  -- End-user JWTs cannot write payment columns. service_role (edge functions)
  -- and direct SQL (no JWT) can. auth.role() is null outside an API request.
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.paid := false;
    new.amount_cents := null;
    new.stripe_payment_intent_id := null;
    new.stripe_payment_method_id := null;
    new.stripe_tip_payment_intent_id := null;
    new.pending_tip_cents := 0;
    new.tip_cents := 0;
    new.payment_status := 'unpaid';
    new.counted_at := null;
    return new;
  end if;

  new.paid := old.paid;
  new.amount_cents := old.amount_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.stripe_payment_method_id := old.stripe_payment_method_id;
  new.stripe_tip_payment_intent_id := old.stripe_tip_payment_intent_id;
  new.pending_tip_cents := old.pending_tip_cents;
  new.tip_cents := old.tip_cents;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

drop view if exists public.driver_charged_tips;
drop function if exists public.driver_earnings(date, date);
drop function if exists public.driver_attributed_tips(date, date);
drop function if exists public.driver_tip_earnings();
drop function if exists public.earnings_week_start(date);
drop function if exists public.tip_attribution();
alter table public.orders drop column if exists tip_charged_at;

commit;
