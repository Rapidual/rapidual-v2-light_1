-- Rollback for migration 0058, and applying it again. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
insert into public.jobs (id, mode, state, zip, bags, bag_cents, client_request_id) values ('d5800000-0000-4000-8000-000000000009', 'on_demand', 'at_washhq', '92660', 2, 1300, gen_random_uuid());
insert into public.job_charges (job_id, kind, status, amount_cents) values ('d5800000-0000-4000-8000-000000000009', 'hold', 'held', 2799);
savepoint money;
\set ON_ERROR_STOP off
\ir 0058_rollback_body.sqlinc
\set ON_ERROR_STOP on
rollback to savepoint money;
select has_table('public', 'job_charges', 'rollback refuses while money is held');
delete from public.job_charges;
\ir 0058_rollback_body.sqlinc
select hasnt_table('public', 'job_charges', 'and works once it is settled');
\ir 0058_apply_body.sqlinc
select has_table('public', 'job_charges', 'and it applies again');
select * from finish();
rollback;
