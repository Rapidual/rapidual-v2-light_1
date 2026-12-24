-- Rollback for migration 0059, and applying it again. Local database only.

begin;
select no_plan();
\ir 0060_rollback_body.sqlinc
\ir 0059_rollback_body.sqlinc
select hasnt_function('public', 'my_trips', 'rollback removes it');
\ir 0059_apply_body.sqlinc
select has_function('public', 'my_trips', 'and it applies again');
select * from finish();
rollback;
