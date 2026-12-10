-- Rolls 0026 back. private.backend_errors stays. 0013 owns it.
-- Forward fix: re-apply 0026_backend_error_alerts.sql.

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('dispatch-backend-alerts');
    exception when others then
      null;
    end;
  end if;
end $$;

drop function if exists public.dispatch_backend_error_alerts();
drop function if exists public.note_backend_alert_failure(text);
drop function if exists public.record_alert_sent(text, text);
drop function if exists public.alert_last_sent(text);
drop function if exists public.alert_fingerprint(text, text);
drop table if exists private.alert_dispatch;
drop table if exists private.alert_sends;
