-- Rolls back 0115. Existing orders and the send-push path stay.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'comms-dispatch';
  end if;
end;
$$;

drop trigger if exists retail_orders_comms_engine on public.retail_orders;
drop trigger if exists orders_comms_engine on public.orders;
drop function if exists private.enqueue_retail_comms();
drop function if exists private.enqueue_laundry_comms();
drop function if exists public.comms_dispatch_tick();
drop function if exists public.register_notification_device_token(text, text);
drop function if exists public.record_notification_delivery(text, text, text, text, jsonb);
drop function if exists public.deactivate_notification_token(text, text);
drop function if exists public.finish_notification_attempt(uuid, text, integer, timestamptz, text, text);
drop function if exists public.claim_notification_outbox(integer);
drop function if exists public.enqueue_customer_milestone(uuid, uuid, text, jsonb, timestamptz);
drop function if exists public.enqueue_customer_notification(uuid, uuid, text, text, jsonb, timestamptz);
drop table if exists public.notification_delivery_events;
drop table if exists public.notification_outbox;
drop table if exists public.notification_device_tokens;
drop table if exists public.notification_preferences;
drop function if exists public.comms_engine();
delete from public.app_settings where key = 'comms_engine';
