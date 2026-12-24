-- Rollback for migration 0057, and applying it again. Local database only.

begin;
select no_plan();
\ir 0060_rollback_body.sqlinc
\ir 0059_rollback_body.sqlinc
\ir 0058_rollback_body.sqlinc
\ir 0057_rollback_body.sqlinc
select hasnt_table('public', 'job_offers', 'rollback removes offers');
select has_table('public', 'jobs', 'and keeps jobs');
\ir 0057_apply_body.sqlinc
select has_table('public', 'job_offers', 'and it applies again');
select * from finish();
rollback;
