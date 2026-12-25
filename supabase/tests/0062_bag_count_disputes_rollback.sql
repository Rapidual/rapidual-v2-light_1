-- Rollback for migration 0062, and applying it again. Local database only.

begin;
select no_plan();
\ir 0062_rollback_body.sqlinc
select hasnt_column('public', 'claims', 'claimed_bags', 'rollback removes it');
select hasnt_table('private', 'order_refunds', 'and the refunds');
\ir 0062_apply_body.sqlinc
select has_column('public', 'claims', 'claimed_bags', 'and it applies again');
select * from finish();
rollback;
