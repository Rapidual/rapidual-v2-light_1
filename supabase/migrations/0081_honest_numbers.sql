-- Two sentences the server sends said more than we know, and three limits the app shows
-- were typed into the app instead of read from the setting that enforces them.
-- Safe to run again.

-- How long Checkr takes isn't ours to promise. A bank's wait is in business days (Stripe).
do $$
declare
  f record;
begin
  for f in
    select p.oid, pg_get_functiondef(p.oid) as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prokind = 'f'
      and (p.prosrc like '%check with Checkr. It takes about 5 minutes.%' or p.prosrc like '%usually take 5 to 10 days to show%')
  loop
    execute replace(replace(f.body,
      'check with Checkr. It takes about 5 minutes.', 'check with Checkr.'),
      'usually take 5 to 10 days to show', 'usually take 5 to 10 business days to show');
  end loop;
end $$;

-- What "Pick up now" promises while someone waits, from the same settings that run it.
create or replace function public.on_demand_rules()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'search_seconds', private.on_demand_int('search_seconds'),
    'wait_seconds', private.on_demand_int('wait_seconds'),
    'cancel_free_seconds', private.on_demand_int('cancel_free_seconds'),
    'night_start', private.on_demand('night_start') #>> '{}',
    'night_end', private.on_demand('night_end') #>> '{}'
  )
$$;
comment on function public.on_demand_rules() is
  'The limits a customer reads while waiting for "Pick up now". The same settings dispatch uses, so the words can''t drift from what happens.';
revoke all on function public.on_demand_rules() from public, anon;
grant execute on function public.on_demand_rules() to authenticated, service_role;
