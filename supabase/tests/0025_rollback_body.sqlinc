-- Rolls 0025 back to the 0016/0017 laundry ledger.
-- private.backend_errors and record_backend_error stay. 0013 owns both.
-- Forward fix: re-apply 0025_laundry_charge_followups.sql and redeploy
-- stripe-retry-laundry and stripe-record-bag-count.
--
-- New payment_status values are mapped onto the previous check before it
-- is restored, in this same transaction:
--   paid -> charged
--   processing -> charging
--   none -> unpaid
--   canceled -> failed
--   authentication_required -> payment_needed
-- A failure before commit leaves the database unchanged.

begin;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('sweep-stuck-laundry-charges');
    exception when others then
      null;
    end;
  end if;
end $$;

drop function if exists public.wake_laundry_payment_sweep();
drop function if exists public.note_laundry_sweep_failure(text, text);
drop function if exists public.release_stuck_laundry_payment(uuid, uuid, text);
drop function if exists public.claim_stuck_laundry_payments(timestamptz);
drop function if exists public.mark_laundry_authentication_required(uuid, text);
drop function if exists public.finish_laundry_charge(uuid, text);
drop function if exists public.apply_laundry_payment_signal(uuid, text, text);
drop function if exists public.claim_laundry_3ds_confirm(uuid, text);

alter table public.payments drop column if exists sweep_leased_until;
alter table public.payments drop column if exists authentication_expires_at;
alter table public.payments drop column if exists confirm_claim_nonce;
alter table private.laundry_retry drop column if exists sweep_request_id;
alter table private.laundry_retry drop column if exists sweep_requested_at;

update public.orders
  set payment_status = 'charged'
  where payment_status = 'paid';

update public.orders
  set payment_status = 'charging'
  where payment_status = 'processing';

update public.orders
  set payment_status = 'unpaid'
  where payment_status = 'none';

update public.orders
  set payment_status = 'failed'
  where payment_status = 'canceled';

update public.orders
  set payment_status = 'payment_needed',
      payment_failed_at = coalesce(payment_failed_at, now())
  where payment_status = 'authentication_required';

create or replace function public.booking_blocked_for(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public as $$
  select coalesce((public.laundry_payment_config()->>'block_booking_when_unpaid')::boolean, true)
    and exists (
      select 1 from public.orders o
      where o.user_id = p_user
        and o.counted_at is not null
        and o.paid = false
        and o.payment_status in ('payment_needed', 'failed', 'charging')
    );
$$;

create or replace function public.account_deletion_block_reason(p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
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
          and payment_status in ('unpaid', 'method_saved', 'charging', 'failed', 'payment_needed')
        )
      )
  ) or exists (
    select 1 from public.retail_orders
    where user_id = p_user
      and status not in ('delivered', 'canceled')
  ) then
    return 'We''ll finish returning your bags first';
  end if;
  return null;
end;
$$;

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders add constraint orders_payment_status_check
  check (payment_status in (
    'unpaid', 'method_saved', 'charging', 'charged', 'failed', 'payment_needed'
  ));

commit;
