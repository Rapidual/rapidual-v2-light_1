-- Applies the 0013 rollback, then asserts the mismatch log is gone.
-- The body is mirrored in 0013_rollback_body.sqlinc. CI diffs that file
-- against supabase/rollbacks/0013_stripe_charge_rejects.sql.
-- The transaction rolls back, so later tests still see 0013.

begin;
select plan(8);

\ir 0013_rollback_body.sqlinc

select has_table('private', 'backend_errors', 'rollback leaves backend_errors for later migrations');
select has_function('public', 'record_backend_error', array['text', 'text', 'text', 'jsonb'], 'rollback leaves record_backend_error');
select hasnt_function(
  'public', 'record_stripe_mismatch',
  array['text', 'text', 'text', 'text', 'text', 'text', 'integer', 'integer', 'integer', 'text', 'text'],
  'record_stripe_mismatch is gone'
);
select hasnt_function(
  'public', 'record_stripe_mismatch',
  array['text', 'text', 'text', 'text', 'text', 'text', 'integer', 'integer', 'integer', 'text', 'text', 'uuid'],
  'the leased record_stripe_mismatch is gone'
);
select hasnt_function('public', 'requeue_stripe_event', array['text', 'text'], 'requeue_stripe_event is gone');
select ok(
  exists (
    select 1 from pg_policy
    where polname = 'backend_errors_service_role'
      and polrelid = 'private.backend_errors'::regclass
  ),
  'rollback leaves the service_role policy'
);
select has_function('public', 'complete_stripe_event', array['text', 'uuid'], 'complete_stripe_event is the two-argument form');
select ok(
  position('mismatch' in pg_get_constraintdef(oid)) = 0,
  'stripe_events status no longer includes mismatch'
)
from pg_constraint
where conrelid = 'public.stripe_events'::regclass
  and conname = 'stripe_events_status_check';

select * from finish();
rollback;
