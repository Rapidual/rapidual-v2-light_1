-- Uneven card groups, a phone prefix before a date, and the lease asserts
-- 0031 does not make. Each one fails when its check is taken back.

begin;
select plan(12);

select is(
  private.redact_text('card 3782 822463 10005 declined') = 'card [card] declined',
  true,
  'P42-31 an Amex grouping is redacted'
);
select is(
  private.redact_text('card 3782  822463  10005 declined') = 'card [card] declined',
  true,
  'P42-31 double spaces are stripped before the Luhn check'
);
select is(
  private.redact_text('card 3782.822463.10005 declined') = 'card [card] declined',
  true,
  'P42-31 dots are stripped before the Luhn check'
);
select is(
  private.redact_text('card 4242 4242 4242 4242 declined') = 'card [card] declined'
    and private.redact_text('card 4242-4242-4242-4242 declined') = 'card [card] declined'
    and private.redact_text('epoch 1700000000000') = 'epoch 1700000000000'
    and private.redact_text('card 1111 1111 1111 1111 declined') = 'card 1111 1111 1111 1111 declined',
  true,
  'P42-31 grouped and dashed cards stay redacted, and a non-Luhn run stays'
);

select is(
  private.redact_text('call +44 7911 123456 - 2026-12-10') = 'call [phone] - 2026-12-10',
  true,
  'P42-32 the phone prefix is redacted and the date stays'
);
select is(
  private.redact_text('call +44 20 7946 0958 - 2026-12-10') = 'call [phone] - 2026-12-10',
  true,
  'P42-32 a second grouping leaves the same date'
);
select is(
  private.redact_text('call +44 7911 123456') = 'call [phone]',
  true,
  'P42-32 a spaced number with no trailing digits is still fully redacted'
);

delete from private.alert_sends;
delete from private.alert_claims;
create temp table n34(nonce text);
insert into n34 values (public.claim_alert_send('fp-34'));
update private.alert_claims
  set claimed_at = now() - interval '90 seconds'
  where fingerprint = 'fp-34';
select is(
  public.renew_alert_send_lease('fp-34', (select nonce from n34)),
  true,
  'P42-33 renew refreshes the nonce that owns the lease'
);
select is(
  (select claimed_at > now() - interval '30 seconds'
    from private.alert_claims where fingerprint = 'fp-34'),
  true,
  'P42-33 renew moves claimed_at forward'
);
update private.alert_claims
  set claimed_at = now() - interval '3 minutes'
  where fingerprint = 'fp-34';
select is(
  public.renew_alert_send_lease('fp-34', (select nonce from n34)),
  false,
  'P42-33 renew refuses an expired lease'
);
update private.alert_claims
  set claimed_at = now()
  where fingerprint = 'fp-34';
select is(
  public.mark_alert_claim('fp-34', 'sent', '33333333-3333-4333-8333-333333333333'),
  false,
  'P42-33 mark ignores a nonce that does not own the lease'
);
select is(
  (select count(*)::int from private.alert_sends where fingerprint = 'fp-34'),
  0,
  'P42-33 a mismatched nonce writes no alert_sends row'
);

select * from finish();
rollback;
