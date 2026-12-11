-- A Luhn-valid card next to other digit groups stays redacted. The leading
-- digit in the Amex case is not part of the 15-digit window, so it remains.
begin;
select plan(9);

select is(private.redact_text('card 4242424242424242 2026-12-10'), 'card [card] 2026-12-10', 'plain PAN then date');
select is(private.redact_text('card 4242 4242 4242 4242 2026-12-10'), 'card [card] 2026-12-10', '4x4 PAN then date');
select is(private.redact_text('card 4242 4242 4242 4242 123'), 'card [card] 123', '4x4 PAN then 3 digits');
select is(private.redact_text('order 12 4242424242424242'), 'order 12 [card]', 'digits then plain PAN');
select is(private.redact_text('amount 500 4242424242424242'), 'amount 500 [card]', 'amount then plain PAN');
select is(private.redact_text('4242424242424242 4242424242424242'), '[card] [card]', 'two PANs side by side');
select is(private.redact_text('5 3782 822463 10005'), '5 [card]', 'single digit then Amex');
select is(private.redact_text('card 4242 4242 4242 4242 12/27') !~ '4242 4242 4242 4242', true, '4x4 PAN then expiry');
select is(
  private.redact_text('ch_4242424242424242') = 'ch_4242424242424242'
    and private.redact_text('trace 4242424242424242abc') = 'trace 4242424242424242abc',
  true,
  'a card run inside a word is left alone'
);

select * from finish();
rollback;
