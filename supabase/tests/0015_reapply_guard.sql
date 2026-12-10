-- Apply 0015 twice after installing the short guard from the original 0012.
-- The second apply must not abort, and the function must end up full.
-- \ir runs the migration file. This transaction rolls the objects back.

begin;

create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
declare
  v_status text;
  v_charged boolean;
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    if to_jsonb(new) ? 'tip_status' and to_jsonb(new)->>'tip_status' is not null then
      v_status := to_jsonb(new)->>'tip_status';
      v_charged := v_status = 'charged';
    else
      v_status := null;
      v_charged := new.tip_cents > 0;
    end if;
    if v_charged then
      if new.tip_charged_at is null then
        new.tip_charged_at := now();
      end if;
    else
      new.tip_charged_at := null;
    end if;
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
    new.tip_charged_at := null;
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
  new.tip_charged_at := old.tip_charged_at;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

\ir ../migrations/0015_driver_tips.sql
\ir ../migrations/0015_driver_tips.sql

select plan(2);

select is(
  (
    select coalesce(string_agg(col, ',' order by col), '')
    from unnest(array[
      'payment_failed_at',
      'charge_retry_count',
      'charge_last_attempt_at',
      'laundry_charge_token',
      'laundry_charge_locked_at',
      'tip_status'
    ]) as col
    where position(col in pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)) = 0
  ),
  '',
  'applying 0015 twice on a short guard restores every frozen column'
);

select ok(
  position('new.laundry_charge_token := old.laundry_charge_token' in pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)) > 0
  and position('new.tip_status := old.tip_status' in pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)) > 0,
  'the restored guard copies the charge token and tip_status from the old row'
);

select * from finish();
rollback;
