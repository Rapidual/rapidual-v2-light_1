-- 0027's apply-time check looks for the argument name p_lease. That name is
-- in the signature even when the comparison is gone. This file checks the
-- comparison itself. It adds no tables and no functions.
--
-- 0027 is frozen. This is the next file after it.

do $assert_lease_predicate$
declare
  v_record text := pg_get_functiondef('public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text,uuid)'::regprocedure);
  v_complete text := pg_get_functiondef('public.complete_stripe_event(text,uuid,text)'::regprocedure);
begin
  if position('v_owner is distinct from p_lease' in v_record) = 0
     or position('lease = p_lease' in v_complete) = 0
     or position('status = ''processing''' in v_complete) = 0
  then
    raise exception 'mismatch functions do not reject a wrong lease';
  end if;
end
$assert_lease_predicate$;
