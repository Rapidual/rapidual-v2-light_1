-- Applies the 0027 rollback. Mirrored by 0027_rollback_body.sqlinc.

begin;
select plan(7);

\ir 0027_rollback_body.sqlinc

select hasnt_column('private', 'backend_errors', 'seen_count', 'seen_count is gone');
select hasnt_column('private', 'backend_errors', 'last_seen', 'last_seen is gone');
select ok(
  position('do nothing' in pg_get_functiondef('public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text)'::regprocedure)) > 0,
  'rollback restores first-insert-wins for a mismatch'
);
select ok(
  position('set acknowledged_at = now()' in pg_get_functiondef('public.requeue_stripe_event(text,text)'::regprocedure)) > 0,
  'rollback restores requeue acknowledging the mismatch row'
);
select ok(
  not has_function_privilege('public', 'public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text)', 'execute')
    and not has_function_privilege('anon', 'public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text)', 'execute')
    and not has_function_privilege('authenticated', 'public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text)', 'execute')
    and has_function_privilege('service_role', 'public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text)', 'execute'),
  'rollback does not leave the restored mismatch function executable by anon'
);
select ok(
  obj_description('public.complete_stripe_event(text,uuid,text)'::regprocedure, 'pg_proc') is null,
  'rollback clears the 0027 comment on complete_stripe_event'
);
select ok(
  obj_description('public.requeue_stripe_event(text,text)'::regprocedure, 'pg_proc') is null,
  'rollback clears the 0027 comment on requeue_stripe_event'
);

select * from finish();
rollback;
