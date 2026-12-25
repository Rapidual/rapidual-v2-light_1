-- Rolls back 0104. Existing hold, capture, care, and refund rows stay.

drop trigger if exists shop_refunds_payment_lifecycle on private.shop_refunds;
drop trigger if exists shop_payments_payment_lifecycle on private.shop_payments;
drop trigger if exists job_charges_payment_lifecycle on public.job_charges;
drop trigger if exists order_refunds_payment_lifecycle on private.order_refunds;
drop trigger if exists claims_payment_lifecycle on public.claims;

drop function if exists private.guard_shop_refund();
drop function if exists private.guard_shop_capture();
drop function if exists private.guard_job_capture();
drop function if exists private.guard_damage_refund();
drop function if exists private.guard_care_claim();
drop function if exists public.record_refund_webhook(text, text, text, jsonb);
drop function if exists private.note_lifecycle(text, uuid, text, text, integer, integer, text, jsonb);
drop table if exists private.payment_lifecycle_events;
drop function if exists public.capture_within_hold(integer, integer);
drop function if exists public.damage_within_cap(integer, integer);
drop function if exists public.care_window_open(timestamptz, timestamptz);
drop function if exists public.payment_lifecycle();
delete from public.app_settings where key = 'payment_lifecycle';
