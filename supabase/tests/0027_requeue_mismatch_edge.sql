-- Edge cases for 0027. A stale lease cannot reopen or acknowledge a mismatch.
-- ignored and null outcomes do not acknowledge. The first mismatch detail stays.

begin;
select plan(74);
set local client_min_messages = warning;

select is((public.claim_stripe_event('e1', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'E1 claim');
select is((public.record_stripe_mismatch(
  'e1', 'payment_intent.succeeded', 'pi_e1', 'ord_e1', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'e1')
)->>'recorded'), 'true', 'E1 first mismatch');
select is(public.complete_stripe_event('e1', (select lease from public.stripe_events where id = 'e1'), 'mismatch'), true, 'E1 stored as mismatch');
select is(public.requeue_stripe_event('e1', 'ada'), true, 'E1 requeue');
select is((public.claim_stripe_event('e1', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'E1 reclaim');
select is((public.record_stripe_mismatch(
  'e1', 'payment_intent.succeeded', 'pi_e1', 'ord_e1', 'tip',
  'PaymentIntent does not match the one stored for this order', 1800, 2500, 2500, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'e1')
)->>'duplicate'), 'true', 'E1 replay mismatches differently');
select is(
  (select kind || '/' || amount_cents::text || '/' || seen_count::text || '/' || last_kind || '/' || last_amount_cents::text
     from private.backend_errors where stripe_event_id = 'e1'),
  'bags/1552/2/tip/2500',
  'E1 keeps the first detail and stores the latest beside it'
);
select is((select first_message from private.backend_errors where stripe_event_id = 'e1'), 'Charge amount does not match the order', 'E1 first message stays');
select is((select last_message from private.backend_errors where stripe_event_id = 'e1'), 'PaymentIntent does not match the one stored for this order', 'E1 last message is the replay');
select is((select context->>'kind' from private.backend_errors where stripe_event_id = 'e1'), 'bags', 'E1 context keeps the first kind');
select is(public.complete_stripe_event('e1', (select lease from public.stripe_events where id = 'e1'), 'mismatch'), true, 'E1 complete mismatch again');
select ok((select acknowledged_at is null from private.backend_errors where stripe_event_id = 'e1'), 'E1 row stays open');
select is(public.requeue_stripe_event('e1', 'ada2'), true, 'E1 requeue again');
select is((public.claim_stripe_event('e1', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'E1 reclaim 2');
select is(public.complete_stripe_event('e1', (select lease from public.stripe_events where id = 'e1'), 'bogus'), false, 'E1 bogus outcome rejected');
select ok((select acknowledged_at is null from private.backend_errors where stripe_event_id = 'e1'), 'E1 bogus outcome leaves the row open');
select is(public.complete_stripe_event('e1', (select lease from public.stripe_events where id = 'e1'), 'ignored'), true, 'E1 ignored completes');
select ok((select acknowledged_at is null from private.backend_errors where stripe_event_id = 'e1'), 'E1 ignored does not acknowledge');

select is((public.claim_stripe_event('e3', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'E3 claim');
select is((public.record_stripe_mismatch(
  'e3', 'payment_intent.succeeded', 'pi_e3', 'ord_e3', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'e3')
)->>'recorded'), 'true', 'E3 mismatch');
select is(public.complete_stripe_event('e3', (select lease from public.stripe_events where id = 'e3'), 'mismatch'), true, 'E3 stored');
update private.backend_errors set acknowledged_at = now() - interval '1 hour' where stripe_event_id = 'e3';
select is(public.requeue_stripe_event('e3', 'ada'), true, 'E3 requeue after a human ack');
select ok(
  (select acknowledged_at < now() - interval '30 minutes'
     from private.backend_errors where stripe_event_id = 'e3' and source = 'stripe-webhook'),
  'E3 requeue keeps the human ack time'
);
select is((public.claim_stripe_event('e3', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'E3 reclaim');
select is((public.record_stripe_mismatch(
  'e3', 'payment_intent.succeeded', 'pi_e3', 'ord_e3', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'e3')
)->>'duplicate'), 'true', 'E3 a fresh mismatch while this lease is held');
select ok((select acknowledged_at is null from private.backend_errors where stripe_event_id = 'e3'), 'E3 the fresh mismatch reopens the row');

select is((public.claim_stripe_event('e3b', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'E3b claim');
select is((public.record_stripe_mismatch(
  'e3b', 'payment_intent.succeeded', 'pi_e3b', 'ord_e3b', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'e3b')
)->>'recorded'), 'true', 'E3b mismatch');
select is(public.complete_stripe_event('e3b', (select lease from public.stripe_events where id = 'e3b'), 'mismatch'), true, 'E3b stored');
update private.backend_errors set acknowledged_at = timestamptz '2026-01-01 00:00:00+00' where stripe_event_id = 'e3b';
select is(public.requeue_stripe_event('e3b', 'ada'), true, 'E3b requeue');
select is((public.claim_stripe_event('e3b', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'E3b reclaim');
select is(public.complete_stripe_event('e3b', (select lease from public.stripe_events where id = 'e3b'), 'settled'), true, 'E3b settle');
select is(
  (select acknowledged_at from private.backend_errors where stripe_event_id = 'e3b'),
  timestamptz '2026-01-01 00:00:00+00',
  'E3b settle keeps the earlier human ack time'
);

select is((public.claim_stripe_event('e4', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'E4 claim');
select is((select count(*)::int from private.backend_errors where stripe_event_id = 'e4'), 0, 'E4 no row');
select is(public.complete_stripe_event('e4', (select lease from public.stripe_events where id = 'e4'), 'mismatch'), false, 'E4 mismatch without a row is refused');
select is((select status from public.stripe_events where id = 'e4'), 'processing', 'E4 stays processing');
select is(public.complete_stripe_event('e4', (select lease from public.stripe_events where id = 'e4'), 'settled'), true, 'E4 settled with no row succeeds');
select is((select count(*)::int from private.backend_errors where stripe_event_id = 'e4'), 0, 'E4 still no row');

select is((public.claim_stripe_event('e_null', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'null outcome claim');
select is((public.record_stripe_mismatch(
  'e_null', 'payment_intent.succeeded', 'pi_null', 'ord_null', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'e_null')
)->>'recorded'), 'true', 'null outcome mismatch');
select is(public.complete_stripe_event('e_null', (select lease from public.stripe_events where id = 'e_null'), 'mismatch'), true, 'null outcome stored');
select is(public.requeue_stripe_event('e_null', 'ada'), true, 'null outcome requeue');
select is((public.claim_stripe_event('e_null', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'null outcome reclaim');
select is(public.complete_stripe_event('e_null', (select lease from public.stripe_events where id = 'e_null'), null), true, 'null outcome completes');
select ok((select acknowledged_at is null from private.backend_errors where stripe_event_id = 'e_null'), 'a null outcome does not acknowledge');

-- Stale replay A records after B has settled. The row stays acknowledged.
select is((public.claim_stripe_event('e_stale', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'stale claim');
select is((public.record_stripe_mismatch(
  'e_stale', 'payment_intent.succeeded', 'pi_stale', 'ord_stale', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'e_stale')
)->>'recorded'), 'true', 'stale first mismatch');
select is(public.complete_stripe_event('e_stale', (select lease from public.stripe_events where id = 'e_stale'), 'mismatch'), true, 'stale stored');
select is(public.requeue_stripe_event('e_stale', 'ada'), true, 'stale requeue');
select is((public.claim_stripe_event('e_stale', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'stale A claims');
create temp table stale_a as select lease as a from public.stripe_events where id = 'e_stale';
update public.stripe_events set updated_at = now() - interval '3 minutes' where id = 'e_stale';
select is((public.claim_stripe_event('e_stale', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'stale B reclaims');
select is(public.complete_stripe_event('e_stale', (select lease from public.stripe_events where id = 'e_stale'), 'settled'), true, 'stale B settles');
select is((public.record_stripe_mismatch(
  'e_stale', 'payment_intent.succeeded', 'pi_stale', 'ord_stale', 'bags',
  'Charge amount does not match the order', 1800, 9999, 9999, 'usd', 'cus_x',
  (select a from stale_a)
)->>'duplicate'), 'true', 'stale A record after settle is a no-op');
select is((select seen_count from private.backend_errors where stripe_event_id = 'e_stale'), 1, 'stale A does not bump the count');
select ok((select acknowledged_at is not null from private.backend_errors where stripe_event_id = 'e_stale'), 'stale A does not reopen the settled row');

-- N7: a null lease while the event is processing writes nothing.
select is((public.claim_stripe_event('n7', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'N7 claim');
select is((public.record_stripe_mismatch(
  'n7', 'payment_intent.succeeded', 'pi_n7', 'ord_n7', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x', null
)->>'recorded'), 'false', 'N7 a null lease is not accepted');
select is((select count(*)::int from private.backend_errors where stripe_event_id = 'n7'), 0, 'N7 no row');

-- N1: the same lease cannot reopen once the event has left processing.
select is((public.claim_stripe_event('n1', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'N1 claim');
select is((public.record_stripe_mismatch(
  'n1', 'payment_intent.succeeded', 'pi_n1', 'ord_n1', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'n1')
)->>'recorded'), 'true', 'N1 recorded');
select is(public.complete_stripe_event('n1', (select lease from public.stripe_events where id = 'n1'), 'mismatch'), true, 'N1 stored');
select is((public.record_stripe_mismatch(
  'n1', 'payment_intent.succeeded', 'pi_n1', 'ord_n1', 'tip',
  'PaymentIntent does not match the one stored for this order', 1800, 2500, 2500, 'usd', 'cus_x',
  (select lease from public.stripe_events where id = 'n1')
)->>'duplicate'), 'true', 'N1 a replay while mismatch is a no-op');
select is((select seen_count from private.backend_errors where stripe_event_id = 'n1'), 1, 'N1 the status guard keeps the count');

-- N2 and M8: B holds processing. A's lease cannot record or complete.
select is(public.requeue_stripe_event('n1', 'ada'), true, 'N2 requeue');
select is((public.claim_stripe_event('n1', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'N2 A claims');
create temp table n2a as select lease as a from public.stripe_events where id = 'n1';
update public.stripe_events set updated_at = now() - interval '3 minutes' where id = 'n1';
select is((public.claim_stripe_event('n1', 'payment_intent.succeeded')->>'outcome'), 'claimed', 'N2 B claims');
select is((public.record_stripe_mismatch(
  'n1', 'payment_intent.succeeded', 'pi_n1', 'ord_n1', 'bags',
  'later amount', 1800, 9999, 9999, 'usd', 'cus_x',
  (select a from n2a)
)->>'duplicate'), 'true', 'N2 the previous lease cannot record');
select is((select seen_count from private.backend_errors where stripe_event_id = 'n1'), 1, 'N2 the lease guard keeps the count');
select is(public.complete_stripe_event('n1', (select a from n2a), 'settled'), false, 'M8 a stale lease cannot complete');
select is((select status from public.stripe_events where id = 'n1'), 'processing', 'M8 the event stays processing');
select ok((select acknowledged_at is null from private.backend_errors where stripe_event_id = 'n1'), 'M8 a stale complete does not acknowledge');

select is(public.complete_stripe_event('e_stale', (select a from stale_a), 'settled'), false, 'a stale lease cannot settle');
select ok(
  not has_function_privilege('authenticated', 'public.requeue_stripe_event(text,text)', 'execute')
    and not has_function_privilege('anon', 'public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text,uuid)', 'execute')
    and has_function_privilege('service_role', 'public.requeue_stripe_event(text,text)', 'execute'),
  'anon and authenticated cannot execute the mismatch functions'
);

select * from finish();
rollback;
