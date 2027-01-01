-- A wrong lease must not record or complete. The argument name p_lease is
-- not enough: 0027's apply check finds that name even if the comparison is gone.

begin;
select plan(13);

select ok(
  position('v_owner is distinct from p_lease' in pg_get_functiondef('public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text,uuid)'::regprocedure)) > 0,
  'record_stripe_mismatch compares the stored lease to p_lease'
);
select ok(
  position('lease = p_lease' in pg_get_functiondef('public.complete_stripe_event(text,uuid,text)'::regprocedure)) > 0
    and position('status = ''processing''' in pg_get_functiondef('public.complete_stripe_event(text,uuid,text)'::regprocedure)) > 0,
  'complete_stripe_event updates only the processing row with that lease'
);
select ok(
  position('p_lease' in pg_get_function_identity_arguments('public.requeue_stripe_event(text,text)'::regprocedure)) = 0,
  'requeue_stripe_event has no lease argument'
);

select is((public.claim_stripe_event('w45', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'wrong-lease claim');
select is((public.record_stripe_mismatch(
  'w45', 'payment_intent.succeeded', 'pi_w45', 'ord_w45', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  '00000000-0000-4000-8000-000000000099'::uuid
)->>'recorded'), 'false', 'record_stripe_mismatch rejects a wrong lease before any row exists');
select is((select count(*)::int from private.backend_errors where stripe_event_id = 'w45'), 0, 'a wrong lease writes no mismatch row');

select is((public.record_stripe_mismatch(
  'w45', 'payment_intent.succeeded', 'pi_w45', 'ord_w45', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'w45')
)->>'recorded'), 'true', 'the owning lease records the mismatch');
select is((public.record_stripe_mismatch(
  'w45', 'payment_intent.succeeded', 'pi_w45', 'ord_w45', 'bags',
  'a later reason', 1800, 1700, 1700, 'usd', 'cus_x',
  '00000000-0000-4000-8000-000000000099'::uuid
)->>'duplicate'), 'true', 'record_stripe_mismatch rejects a wrong lease after the row exists');
select is((select seen_count from private.backend_errors where stripe_event_id = 'w45'), 1, 'a wrong lease does not bump seen_count');

select is(public.complete_stripe_event('w45', '00000000-0000-4000-8000-000000000099'::uuid, 'mismatch'), false, 'complete_stripe_event rejects a wrong lease for mismatch');
select is(public.complete_stripe_event('w45', '00000000-0000-4000-8000-000000000099'::uuid, 'settled'), false, 'complete_stripe_event rejects a wrong lease for settled');
select is(public.complete_stripe_event('w45', '00000000-0000-4000-8000-000000000099'::uuid, 'ignored'), false, 'complete_stripe_event rejects a wrong lease for ignored');
select ok(
  (select status = 'processing' from public.stripe_events where id = 'w45')
    and (select acknowledged_at is null from private.backend_errors where stripe_event_id = 'w45'),
  'a wrong lease leaves the event processing and the row open'
);

select * from finish();
rollback;
