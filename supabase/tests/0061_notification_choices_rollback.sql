-- Rollback for migration 0061, and applying it again. Local database only.

begin;
select no_plan();
\ir 0061_rollback_body.sqlinc
select hasnt_table('public', 'notification_choices', 'rollback removes it');
\ir 0061_apply_body.sqlinc
select has_table('public', 'notification_choices', 'and it applies again');
select * from finish();
rollback;
