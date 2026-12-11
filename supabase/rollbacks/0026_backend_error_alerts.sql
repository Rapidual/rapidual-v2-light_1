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

drop trigger if exists backend_errors_close_alert_lease on private.backend_errors;
drop function if exists private.close_alert_lease_on_ack();
drop function if exists public.dispatch_backend_error_alerts();
drop function if exists public.note_backend_alert_failure(text, text);
drop function if exists public.note_backend_alert_failure(text);
drop function if exists public.record_alert_heartbeat(text, text);
drop function if exists public.claim_alert_nonce(text, timestamptz);
drop function if exists public.renew_alert_send_lease(text, text);
drop function if exists public.mark_alert_claim(text, text, text);
drop function if exists public.mark_alert_claim(text, text);
drop function if exists public.claim_alert_send(text);
drop function if exists private.alert_response_configured(text);
drop function if exists private.note_alert_sender_flapping();
drop function if exists private.card_luhn_ok(text);
drop function if exists private.expire_alert_send_leases();
drop function if exists public.alert_signing_secret();
drop function if exists public.redact_alert_text(text);
drop function if exists private.redact_text(text);
drop function if exists public.record_alert_sent(text, text);
drop function if exists public.alert_last_sent(text);
drop function if exists public.alert_fingerprint(text, text, text, text);
drop function if exists public.alert_fingerprint(text, text, text);
drop function if exists public.alert_fingerprint(text, text);
alter table private.backend_errors drop column if exists resolved_at;
drop table if exists private.alert_heartbeats;
drop table if exists private.alert_nonces;
drop table if exists private.alert_claims;
drop table if exists private.alert_dispatch;
drop table if exists private.alert_sends;
