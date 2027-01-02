-- Undoes 0145. Alerts that aren't set up are an error again.
do $$
declare
  v_src text := pg_get_functiondef('public.dispatch_backend_error_alerts()'::regprocedure);
begin
  v_src := replace(v_src, $q$    perform private.note_alerts_off('private.alert_dispatch.function_url' || case when coalesce(pg_catalog.btrim(public.alert_signing_secret()), '') = '' then ', alert_signing_secret in Vault' else '' end);$q$, $q$    perform public.note_backend_alert_failure('alert_dispatch is not configured', 'alert-dispatch');$q$);
  v_src := replace(v_src, $q$    perform private.note_alerts_off('alert_signing_secret in Vault');$q$, $q$    perform public.note_backend_alert_failure('alert_signing_secret is not in vault', 'alert-dispatch');$q$);
  execute v_src;
end;
$$;
drop function if exists public.note_alerts_off(text);
drop function if exists private.note_alerts_off(text);
