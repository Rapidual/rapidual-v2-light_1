-- Rollback for migration 0056, and applying it again. Local database only.

begin;
select no_plan();
\ir 0060_rollback_body.sqlinc
\ir 0059_rollback_body.sqlinc
\ir 0058_rollback_body.sqlinc
\ir 0057_rollback_body.sqlinc
\ir 0056_rollback_body.sqlinc
select hasnt_table('public', 'driver_locations', 'rollback removes positions');
select has_function('public', 'go_online', 'and keeps shifts');
\ir 0056_apply_body.sqlinc
select has_table('public', 'driver_locations', 'and it applies again');
select * from finish();
rollback;
