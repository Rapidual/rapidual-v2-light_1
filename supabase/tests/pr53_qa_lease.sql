-- Renew nonce ownership. Each assertion fails if that check is removed.
begin;
select plan(9);
delete from private.alert_sends;
delete from private.alert_claims;

create temp table qn(fp text, nonce text);
insert into qn values ('fp-q1', public.claim_alert_send('fp-q1'));
update private.alert_claims set claimed_at = now() - interval '90 seconds' where fingerprint = 'fp-q1';
select is(public.renew_alert_send_lease('fp-q1', '33333333-3333-4333-8333-333333333333'), false, 'Q1 renew refuses a nonce that does not own the lease');
select is((select claimed_at < now() - interval '60 seconds' from private.alert_claims where fingerprint = 'fp-q1'), true, 'Q1b a refused renew leaves claimed_at alone');

insert into qn values ('fp-q2', public.claim_alert_send('fp-q2'));
select is(public.mark_alert_claim('fp-q2', 'sent', (select nonce from qn where fp = 'fp-q2')), true, 'Q2 setup: mark sent');
select is(public.renew_alert_send_lease('fp-q2', (select nonce from qn where fp = 'fp-q2')), false, 'Q2 renew refuses a claim that is no longer claimed');

select is(public.mark_alert_claim('fp-q2', 'sent', (select nonce from qn where fp = 'fp-q2')), false, 'Q3 a second mark on a sent claim is refused');
select is((select count(*)::int from private.alert_sends where fingerprint = 'fp-q2'), 1, 'Q3b exactly one alert_sends row');

insert into qn values ('fp-q4a', public.claim_alert_send('fp-q4a'));
insert into qn values ('fp-q4b', public.claim_alert_send('fp-q4b'));
update private.alert_claims set claimed_at = now() - interval '90 seconds' where fingerprint in ('fp-q4a', 'fp-q4b');
select is(public.renew_alert_send_lease('fp-q4a', (select nonce from qn where fp = 'fp-q4a')), true, 'Q4 renew own claim');
select is((select claimed_at < now() - interval '60 seconds' from private.alert_claims where fingerprint = 'fp-q4b'), true, 'Q4b the other fingerprint is not renewed');

select is(public.renew_alert_send_lease('fp-q4a', 'not-a-uuid') is false and public.mark_alert_claim('fp-q4a', 'sent', 'not-a-uuid') is false, true, 'Q5 malformed nonce returns false from renew and mark');
select * from finish();
rollback;
