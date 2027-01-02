-- 0145: Alerts that aren't set up are off, not broken.
--
-- Every five minutes a job looks for server errors to send. Without a place to send them, it wrote an error of its own, over and over, and
-- "check-backend-errors" failed each time because of it. So the real errors were buried under one that only said nobody had set up alerts.
--
-- Now, with the address or the signing key missing, the job stops there. Once a day it leaves one note saying what's missing, already
-- marked as seen, so nothing goes red. The day both are there, the next run sends. Nothing else has to change.

create or replace function private.note_alerts_off(p_missing text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  -- Two runs at once still leave one note.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('alerts-off'));
  if exists (select 1 from private.backend_errors e where e.source = 'alert-sender' and e.context ->> 'fingerprint' = 'alerts-off' and e.at > pg_catalog.now() - interval '24 hours') then
    return false;
  end if;
  perform public.record_backend_info('alert-sender', pg_catalog.left('Alerts are off. To turn them on, set: ' || p_missing, 500), '{"fingerprint": "alerts-off"}'::jsonb);
  return true;
end;
$$;
revoke all on function private.note_alerts_off(text) from public, anon, authenticated;

-- send-backend-alert says it here when it has no email address to send to.
create or replace function public.note_alerts_off(p_missing text)
returns boolean language sql security definer set search_path = ''
as $$ select private.note_alerts_off(p_missing) $$;
revoke all on function public.note_alerts_off(text) from public, anon, authenticated;
grant execute on function public.note_alerts_off(text) to service_role;

do $$
declare
  v_src text := pg_get_functiondef('public.dispatch_backend_error_alerts()'::regprocedure);
  v_url text := $q$    perform public.note_backend_alert_failure('alert_dispatch is not configured', 'alert-dispatch');$q$;
  v_key text := $q$    perform public.note_backend_alert_failure('alert_signing_secret is not in vault', 'alert-dispatch');$q$;
begin
  if position('private.note_alerts_off' in v_src) = 0 then
    if position(v_url in v_src) = 0 or position(v_key in v_src) = 0 then raise exception 'dispatch_backend_error_alerts is not the version this migration knows'; end if;
    v_src := replace(v_src, v_url, $q$    perform private.note_alerts_off('private.alert_dispatch.function_url' || case when coalesce(pg_catalog.btrim(public.alert_signing_secret()), '') = '' then ', alert_signing_secret in Vault' else '' end);$q$);
    v_src := replace(v_src, v_key, $q$    perform private.note_alerts_off('alert_signing_secret in Vault');$q$);
    execute v_src;
  end if;
end;
$$;

-- The ones it already wrote. A failed send to a real address stays open.
update private.backend_errors set acknowledged_at = now()
  where source = 'alert-sender' and acknowledged_at is null and message in ('alert_dispatch is not configured', 'alert_signing_secret is not in vault');
