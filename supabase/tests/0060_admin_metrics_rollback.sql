-- Rollback for migration 0060, and applying it again. Local database only.

begin;
select no_plan();
\ir 0060_rollback_body.sqlinc
select hasnt_function('public', 'business_metrics', 'rollback removes it');
\ir 0060_apply_body.sqlinc
select has_function('public', 'business_metrics', 'and it applies again');
select * from finish();
rollback;
