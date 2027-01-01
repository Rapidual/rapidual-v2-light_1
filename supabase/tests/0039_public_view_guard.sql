-- B-280. Fails when a view in an API-exposed schema can leak a secret.
-- The check reads the catalog, so a view added by any later migration is
-- covered without editing this file. A view that has to read a function must
-- be added to reviewed_functions below, which is the review.

begin;
select plan(20);

create function pg_temp.view_leaks()
returns table (view_name text, reason text)
language sql
stable
as $$
  with views as (
    select c.oid, c.relname::text as name, c.relkind, c.reloptions, r.oid as rule_oid, r.ev_action::text as tree
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_rewrite r on r.ev_class = c.oid and r.rulename = '_RETURN'
    where n.nspname in ('public', 'graphql_public')
      and c.relkind in ('v', 'm')
      and not exists (
        select 1 from pg_depend d
        where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
      )
  ),
  sensitive(pattern) as (
    values ('(^|_)(tokens?|secrets?|password|passwd|nonce|leased?|otp|api_?key|private_key|signature)(_|$)|^stripe_|payment_(intent|method)_id|(^|_)(email|phone)(_|$)')
  ),
  -- Function that hides its source columns from pg_depend. Read it before adding it.
  reviewed_functions(name) as (
    values ('public.driver_attributed_tips'), ('auth.uid'), ('auth.role'), ('auth.jwt')
  )
  select v.name, 'not security_invoker'
  from views v
  where v.relkind = 'v'
    and not coalesce(v.reloptions, '{}') && array['security_invoker=true', 'security_invoker=on', 'security_invoker=1']
  union all
  select v.name, 'materialized view readable by a client role'
  from views v
  where v.relkind = 'm'
    and (has_table_privilege('anon', v.oid, 'select') or has_table_privilege('authenticated', v.oid, 'select'))
  union all
  select distinct v.name, 'writable by a client role'
  from views v,
       unnest(array['anon', 'authenticated']) as r(role),
       unnest(array['insert', 'update', 'delete', 'truncate']) as p(priv)
  where has_table_privilege(r.role, v.oid, p.priv)
  union all
  select v.name, 'reads ' || n.nspname || '.' || t.relname || '.' || a.attname
  from views v
  join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = v.rule_oid
    and d.refclassid = 'pg_class'::regclass and d.refobjid <> v.oid and d.refobjsubid > 0
  join pg_class t on t.oid = d.refobjid
  join pg_namespace n on n.oid = t.relnamespace
  join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
  cross join sensitive s
  where a.attname ~* s.pattern
  union all
  select distinct v.name, 'reads schema ' || n.nspname
  from views v
  join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = v.rule_oid
    and d.refclassid = 'pg_class'::regclass and d.refobjid <> v.oid
  join pg_class t on t.oid = d.refobjid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname not in ('public', 'graphql_public')
  union all
  -- A whole-row reference (to_jsonb(o), select o) records no column dependency.
  select v.name, 'whole-row reference'
  from views v
  where v.tree ~ ':varattno 0 '
  union all
  select distinct v.name, 'reads unreviewed function ' || n.nspname || '.' || p.proname
  from views v
  join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = v.rule_oid
    and d.refclassid = 'pg_proc'::regclass
  join pg_proc p on p.oid = d.refobjid
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname <> 'pg_catalog'
    and (p.prosecdef or n.nspname || '.' || p.proname not in (select f.name from reviewed_functions f))
  union all
  select v.name, 'exposes a column named ' || a.attname
  from views v
  join pg_attribute a on a.attrelid = v.oid and a.attnum > 0 and not a.attisdropped
  cross join sensitive s
  where a.attname ~* s.pattern
$$;

-- The real schema.
select is_empty(
  'select * from pg_temp.view_leaks()',
  'no public view exposes a secret or sensitive column'
);
select has_view('public', 'impact_driver_days', 'the audited view is present, so the check above is not vacuous');
select is(
  has_table_privilege('authenticated', 'public.impact_driver_days', 'select'),
  false,
  '0039 did not hand a client role a SELECT that 0006 withheld'
);

-- Each way to leak is caught. pgTAP rolls these back with the test.
create view public.t_no_invoker as select id from public.orders;
revoke all on public.t_no_invoker from public, anon, authenticated;
select is((select string_agg(reason, '; ') from pg_temp.view_leaks() where view_name = 't_no_invoker'), 'not security_invoker', 'a definer view is caught');

create view public.t_writable with (security_invoker = true) as select id from public.orders;
select is((select string_agg(reason, '; ') from pg_temp.view_leaks() where view_name = 't_writable'), 'writable by a client role', 'the default write grant is caught');

create view public.t_star with (security_invoker = true) as select * from public.push_tokens;
revoke all on public.t_star from public, anon, authenticated;
select ok(exists (select 1 from pg_temp.view_leaks() where view_name = 't_star' and reason = 'reads public.push_tokens.token'), 'select * over a token table is caught');

create view public.t_renamed with (security_invoker = true) as select user_id, token as label from public.push_tokens;
revoke all on public.t_renamed from public, anon, authenticated;
select is((select string_agg(reason, '; ') from pg_temp.view_leaks() where view_name = 't_renamed'), 'reads public.push_tokens.token', 'a renamed secret column is caught');

create view public.t_filtered with (security_invoker = true) as select user_id from public.push_tokens where token like 'a%';
revoke all on public.t_filtered from public, anon, authenticated;
select is((select string_agg(reason, '; ') from pg_temp.view_leaks() where view_name = 't_filtered'), 'reads public.push_tokens.token', 'a secret used only in a filter is caught');

create view public.t_whole_row with (security_invoker = true) as select o.id, to_jsonb(o) as doc from public.orders o;
revoke all on public.t_whole_row from public, anon, authenticated;
select is((select string_agg(reason, '; ') from pg_temp.view_leaks() where view_name = 't_whole_row'), 'whole-row reference', 'a whole row packed into json is caught');

create view public.t_stripe with (security_invoker = true) as select id, stripe_customer_id from public.profiles;
revoke all on public.t_stripe from public, anon, authenticated;
select ok(exists (select 1 from pg_temp.view_leaks() where view_name = 't_stripe' and reason = 'reads public.profiles.stripe_customer_id'), 'a Stripe id is caught');

create view public.t_auth with (security_invoker = true) as select id from auth.users;
revoke all on public.t_auth from public, anon, authenticated;
select is((select string_agg(reason, '; ') from pg_temp.view_leaks() where view_name = 't_auth'), 'reads schema auth', 'a view over auth is caught');

create function public.t_definer() returns table (x text) language sql stable security definer set search_path = public as $f$ select token from public.push_tokens $f$;
create view public.t_function with (security_invoker = true) as select x from public.t_definer();
revoke all on public.t_function from public, anon, authenticated;
select is((select string_agg(reason, '; ') from pg_temp.view_leaks() where view_name = 't_function'), 'reads unreviewed function public.t_definer', 'a definer function behind a view is caught');

create materialized view public.t_matview as select id from public.orders;
grant select on public.t_matview to authenticated;
select ok(exists (select 1 from pg_temp.view_leaks() where view_name = 't_matview' and reason = 'materialized view readable by a client role'), 'a client-readable materialized view is caught');

create view public.t_clean with (security_invoker = true) as select id, stage from public.orders;
revoke all on public.t_clean from public, anon, authenticated;
grant select on public.t_clean to authenticated;
select is_empty($$select * from pg_temp.view_leaks() where view_name = 't_clean'$$, 'a column-safe read-only view passes');

drop view public.t_no_invoker, public.t_writable, public.t_star, public.t_renamed, public.t_filtered,
  public.t_whole_row, public.t_stripe, public.t_auth, public.t_function;
drop materialized view public.t_matview;
drop function public.t_definer();

-- What the migration does to a view that arrived with the default grants.
create view public.t_default with (security_invoker = false) as select id, stage from public.orders;
\ir 0039_apply_body.sqlinc
select is(has_table_privilege('authenticated', 'public.t_default', 'select'), true, 'authenticated keeps SELECT');
select is(has_table_privilege('authenticated', 'public.t_default', 'insert,update,delete,truncate'), false, 'authenticated loses every write');
select is(has_table_privilege('anon', 'public.t_default', 'select'), false, 'anon loses SELECT');
select is_empty('select * from pg_temp.view_leaks()', 'the schema is clean after 0039 runs over it');
drop view public.t_default;

-- Rollback restores the 0015 grant when that view exists, and runs without it.
\ir 0039_rollback_body.sqlinc
select ok(
  to_regclass('public.driver_charged_tips') is null
  or has_table_privilege('authenticated', to_regclass('public.driver_charged_tips'), 'insert'),
  'the rollback puts back the grant 0039 removed'
);
\ir 0039_apply_body.sqlinc
select is_empty('select * from pg_temp.view_leaks()', 're-applying after the rollback is clean');

select * from finish();
rollback;
