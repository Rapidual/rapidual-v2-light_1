-- Applies the 0014 rollback. Mirrored by 0014_rollback_body.sqlinc.

begin;
select plan(7);

\ir 0014_rollback_body.sqlinc

select hasnt_column('public', 'retail_orders', 'checkout_attempt_id', 'checkout attempt id is gone');
select hasnt_column('public', 'retail_orders', 'checkout_fingerprint', 'checkout fingerprint is gone');
select hasnt_column('public', 'retail_orders', 'checkout_nonce', 'the derived-key nonce is gone');
select hasnt_function(
  'public', 'claim_retail_checkout',
  array['uuid', 'uuid', 'text', 'integer', 'text', 'jsonb'],
  'claim_retail_checkout is gone'
);
select hasnt_function(
  'public', 'claim_retail_checkout',
  array['uuid', 'text', 'text', 'integer', 'text', 'jsonb'],
  'the text claim_retail_checkout is gone'
);
select hasnt_table('private', 'legacy_checkout_uses', 'the legacy checkout counter is gone');
select has_function('public', 'protect_retail_payment_fields', 'the retail payment guard remains');

select * from finish();
rollback;
