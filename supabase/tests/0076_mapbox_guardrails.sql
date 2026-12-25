-- pgTAP for migration 0076. Local database only.

begin;
select plan(8);

select has_table('public', 'routing_matrix_cache', 'matrix cache exists');
select has_table('public', 'routing_mapbox_usage', 'monthly usage exists');
select has_function('public', 'claim_routing_matrix_elements', array['text', 'integer', 'integer'], 'claim function exists');
select is(public.claim_routing_matrix_elements('2026-12', 4, 4), true, 'a claim within the cap succeeds');
select is(public.claim_routing_matrix_elements('2026-12', 1, 4), false, 'a claim past the cap is refused');

\ir 0076_rollback_body.sqlinc
select hasnt_table('public', 'routing_matrix_cache', 'rolls back');
\ir 0076_apply_body.sqlinc
select has_table('public', 'routing_matrix_cache', 'and applies again');
select has_function('public', 'claim_routing_matrix_elements', array['text', 'integer', 'integer'], 'claim function returns');

select * from finish();
rollback;
