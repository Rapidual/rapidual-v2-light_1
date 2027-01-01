-- B-280. No public view may expose a secret or sensitive column.
--
-- Audit of every view in the migration set (0001-0038, all open branches):
--   impact_driver_days   0006  driver id, service date, and stop counts
--   driver_charged_tips  0015  the signed-in driver's own charged tips
-- Both already set security_invoker, name their columns, and read no secret.
-- What was left over is the Supabase default privilege: authenticated held
-- INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, and MAINTAIN on
-- driver_charged_tips, because 0015 revoked only public and anon.
--
-- This runs over the catalog, not a list of names, so it covers 0015 on the
-- merged stack and is a no-op where a view is not there yet. SELECT is kept
-- exactly as each view's own migration granted it.
-- supabase/tests/0039_public_view_guard.sql is the standing check: it fails
-- when a later migration adds a view that breaks the rule.

do $$
declare
  v record;
  v_select boolean;
begin
  for v in
    select c.oid, format('%I.%I', n.nspname, c.relname) as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'v'
      -- An extension owns its views. This project does not.
      and not exists (
        select 1 from pg_depend d
        where d.classid = 'pg_class'::regclass
          and d.objid = c.oid
          and d.deptype = 'e'
      )
  loop
    v_select := has_table_privilege('authenticated', v.oid, 'select');
    execute format('alter view %s set (security_invoker = true)', v.name);
    execute format('revoke all on table %s from public, anon, authenticated', v.name);
    if v_select then
      execute format('grant select on table %s to authenticated', v.name);
    end if;
  end loop;
end;
$$;
