-- Puts back the default write privileges 0041 removed. 0006 had already
-- revoked impact_driver_days from the client roles, so only the 0015 view
-- changes. security_invoker was set by 0006 and 0015 and stays.
-- No transaction of its own. Run under psql -1.

do $$
begin
  if to_regclass('public.driver_charged_tips') is not null then
    execute 'grant all on table public.driver_charged_tips to authenticated';
  end if;
end;
$$;
