-- QA re-gate probes for the laundry sweep, the bounded 3DS hold, and paid
-- clearing the lease in one call. Rolled back with the rest of pgTAP.

begin;
select plan(25);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
)
select
  '00000000-0000-0000-0000-000000000000',
  ('a35a35a3-0000-4000-8000-0000000000a' || n)::uuid,
  'authenticated', 'authenticated', 'p35rg' || n || '@rapidual.test', 'x', now(),
  '{}', '{}', now(), now(), '', '', '', '', false, false
from generate_series(1, 5) n;

insert into public.orders (id, user_id, stage, bag_count, scheduled_for) values
 ('b35b1001-0000-4000-8000-000000000001', 'a35a35a3-0000-4000-8000-0000000000a1', 'delivered', 2, '2026-08-01T18:00:00Z'),
 ('b35b1002-0000-4000-8000-000000000002', 'a35a35a3-0000-4000-8000-0000000000a2', 'delivered', 2, '2026-08-02T18:00:00Z'),
 ('b35b1003-0000-4000-8000-000000000003', 'a35a35a3-0000-4000-8000-0000000000a3', 'delivered', 2, '2026-08-03T18:00:00Z'),
 ('b35b1004-0000-4000-8000-000000000004', 'a35a35a3-0000-4000-8000-0000000000a4', 'delivered', 2, '2026-08-04T18:00:00Z'),
 ('b35b1005-0000-4000-8000-000000000005', 'a35a35a3-0000-4000-8000-0000000000a5', 'delivered', 2, '2026-08-05T18:00:00Z');

update public.orders o
  set paid = false,
      payment_status = 'charging',
      amount_cents = 1200,
      counted_at = now() - interval '1 hour',
      stripe_payment_intent_id = case o.id::text
        when 'b35b1001-0000-4000-8000-000000000001' then 'pi_rg_hold'
        when 'b35b1003-0000-4000-8000-000000000003' then 'pi_rg_fail'
        when 'b35b1004-0000-4000-8000-000000000004' then 'pi_rg_exp'
        else null
      end
  where o.id::text like 'b35b100%';

insert into public.payments (id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id, created_at) values
 ('c35c1001-0000-4000-8000-000000000001', 'b35b1001-0000-4000-8000-000000000001', 'processing', 1200, 2, 'pi_rg_hold', now() - interval '30 minutes'),
 ('c35c1002-0000-4000-8000-000000000002', 'b35b1002-0000-4000-8000-000000000002', 'processing', 1200, 2, null, now() - interval '30 minutes'),
 ('c35c1003-0000-4000-8000-000000000003', 'b35b1003-0000-4000-8000-000000000003', 'processing', 1200, 2, 'pi_rg_fail', now() - interval '30 minutes'),
 ('c35c1004-0000-4000-8000-000000000004', 'b35b1004-0000-4000-8000-000000000004', 'processing', 1200, 2, 'pi_rg_exp', now() - interval '30 minutes');

select is(public.mark_laundry_authentication_required('b35b1001-0000-4000-8000-000000000001', 'pi_rg_hold')->>'applied', 'true', '3DS mark applies to the live processing row');
create temp table e1 as select authentication_expires_at as e from public.payments where id = 'c35c1001-0000-4000-8000-000000000001';
select ok((select e from e1) between now() + interval '5 hours 59 minutes' and now() + interval '6 hours 1 minute', 'hold expiry is 6 h out');
select public.mark_laundry_authentication_required('b35b1001-0000-4000-8000-000000000001', 'pi_rg_hold');
select is((select authentication_expires_at from public.payments where id = 'c35c1001-0000-4000-8000-000000000001'), (select e from e1), 'a second mark does not move authentication_expires_at');
select is((select payment_status from public.orders where id = 'b35b1001-0000-4000-8000-000000000001'), 'authentication_required', 'order shows authentication_required');
select is((select failure_reason || '/' || status from public.payments where id = 'c35c1001-0000-4000-8000-000000000001'), 'authentication_required/processing', 'payment stays processing on the same intent');

create temp table c1 as select public.claim_stuck_laundry_payments(now()) as r;
select ok((select r->'rows' @> '[{"payment_id":"c35c1002-0000-4000-8000-000000000002"}]' from c1), 'null-intent processing row is claimed');
select ok((select not (r->'rows' @> '[{"payment_id":"c35c1001-0000-4000-8000-000000000001"}]') from c1), 'an unexpired 3DS hold is not claimed');
select ok((select r->'rows' @> '[{"order_id":"b35b1005-0000-4000-8000-000000000005","payment_id":null}]' from c1), 'a charging order with no payment row is claimed');
select is(public.release_stuck_laundry_payment('b35b1002-0000-4000-8000-000000000002', 'c35c1002-0000-4000-8000-000000000002', 'no_intent')->>'applied', 'true', 'release closes the null-intent row');
select is((select payment_status || '/' || (payment_failed_at is not null)::text from public.orders where id = 'b35b1002-0000-4000-8000-000000000002'), 'payment_needed/true', 'null-intent order lands on payment_needed');
select is((select status from public.payments where id = 'c35c1002-0000-4000-8000-000000000002'), 'canceled', 'null-intent payment row is closed');

update public.payments set failure_reason = 'authentication_required', authentication_expires_at = now() - interval '1 minute' where id = 'c35c1004-0000-4000-8000-000000000004';
update public.orders set payment_status = 'authentication_required' where id = 'b35b1004-0000-4000-8000-000000000004';
create temp table c2 as select public.claim_stuck_laundry_payments(now() + interval '11 minutes') as r;
select ok((select r->'rows' @> '[{"payment_id":"c35c1004-0000-4000-8000-000000000004"}]' from c2), 'an expired 3DS hold is claimed');
select is(public.release_stuck_laundry_payment('b35b1004-0000-4000-8000-000000000004', 'c35c1004-0000-4000-8000-000000000004', 'expire_authentication')->>'applied', 'true', 'expiry releases the hold');
select is((select payment_status from public.orders where id = 'b35b1004-0000-4000-8000-000000000004'), 'payment_needed', 'an expired hold becomes payment_needed');
select ok(exists(select 1 from public.due_laundry_charge_retries(now() + interval '30 days') d where d.order_id = 'b35b1004-0000-4000-8000-000000000004'), 'the released order enters the retry schedule');
select ok(public.booking_blocked_for('a35a35a3-0000-4000-8000-0000000000a4'), 'a payment_needed order blocks a new booking');

select public.mark_laundry_authentication_required('b35b1003-0000-4000-8000-000000000003', 'pi_rg_fail');
update public.orders set payment_status = 'payment_needed' where id = 'b35b1003-0000-4000-8000-000000000003';
update public.payments set status = 'failed', finished_at = now() where id = 'c35c1003-0000-4000-8000-000000000003';
select is(public.mark_laundry_authentication_required('b35b1003-0000-4000-8000-000000000003', 'pi_rg_fail')->>'applied', 'false', 'a late mark on a settled payment does not apply');
select is((select payment_status from public.orders where id = 'b35b1003-0000-4000-8000-000000000003'), 'payment_needed', 'a late mark leaves payment_needed untouched');

create temp table n1 as
  select public.claim_laundry_3ds_confirm('b35b1001-0000-4000-8000-000000000001', 'pi_rg_hold') as n;
select ok(
  (select n from n1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (select n from n1) = (select confirm_claim_nonce::text from public.payments where id = 'c35c1001-0000-4000-8000-000000000001'),
  'a 3DS confirm claim returns the nonce stored on the payment'
);
select is(
  public.claim_laundry_3ds_confirm('b35b1001-0000-4000-8000-000000000001', 'pi_rg_hold') is null,
  true,
  'a second claim inside the lease does not take a new nonce'
);
update public.payments
  set sweep_leased_until = now() - interval '1 second'
  where id = 'c35c1001-0000-4000-8000-000000000001';
select is(
  public.claim_laundry_3ds_confirm('b35b1001-0000-4000-8000-000000000001', 'pi_rg_hold')
    is distinct from (select n from n1),
  true,
  'a reclaimed lease returns a different nonce'
);
select is(public.finish_laundry_charge('b35b1001-0000-4000-8000-000000000001', 'pi_rg_hold')->>'applied', 'true', 'success finishes the held order');
select is((
  select paid::text || '/' || payment_status || '/' || (authentication_expires_at is null)::text || '/' || (sweep_leased_until is null)::text
  from public.orders o
  join public.payments p on p.order_id = o.id
  where o.id = 'b35b1001-0000-4000-8000-000000000001'
), 'true/paid/true/true', 'paid, status paid, and the lease are cleared in one call');
select is(public.release_stuck_laundry_payment('b35b1001-0000-4000-8000-000000000001', 'c35c1001-0000-4000-8000-000000000001', 'expire_authentication')->>'reason', 'already_paid', 'a late release cannot undo a paid order');
select is(public.finish_laundry_charge('b35b1004-0000-4000-8000-000000000004', 'pi_rg_exp')->>'applied', 'true', 'a late success after expiry still pays the order');

select * from finish();
rollback;
