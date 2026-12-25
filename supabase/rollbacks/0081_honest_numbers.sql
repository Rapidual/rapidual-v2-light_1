drop function if exists public.on_demand_rules();
do $$
declare
  f record;
begin
  for f in
    select p.oid, pg_get_functiondef(p.oid) as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prokind = 'f'
      and (p.prosrc like '%Finish your background check with Checkr.''%' or p.prosrc like '%usually take 5 to 10 business days to show%')
  loop
    execute replace(replace(f.body,
      'Finish your background check with Checkr.''', 'Finish your background check with Checkr. It takes about 5 minutes.'''),
      'usually take 5 to 10 business days to show', 'usually take 5 to 10 days to show');
  end loop;
end $$;
