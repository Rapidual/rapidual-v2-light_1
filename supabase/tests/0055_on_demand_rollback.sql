-- Rollback for migration 0055, and applying it again. Local database only.

begin;
select no_plan();
\ir 0060_rollback_body.sqlinc
\ir 0059_rollback_body.sqlinc
\ir 0058_rollback_body.sqlinc
\ir 0057_rollback_body.sqlinc
\ir 0056_rollback_body.sqlinc
\ir 0055_rollback_body.sqlinc
select hasnt_table('public', 'jobs', 'rollback removes it');
\ir 0055_apply_body.sqlinc
select has_table('public', 'jobs', 'and it applies again');
select * from finish();
rollback;
