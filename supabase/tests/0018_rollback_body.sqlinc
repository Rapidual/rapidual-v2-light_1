-- Manual rollback for 0018_sweep_abandoned_carts. Not applied by Supabase.

do $$
begin
  perform cron.unschedule(jobid)
  from cron.job
  where jobname in ('sweep-abandoned-carts', 'check-abandoned-cart-sweep');
exception
  when others then
    null;
end $$;

drop index if exists private.backend_errors_open_sweep_intent_uidx;
drop trigger if exists retail_orders_abandon_guard on public.retail_orders;
drop function if exists public.guard_retail_abandon_cancel();
drop function if exists public.note_refund_permission_error(text);
drop function if exists public.note_canceled_retail_refund(text, text, text, text);
drop function if exists public.clear_unknown_sweep_streak(uuid);
drop function if exists public.abandon_unknown_sweep_order(uuid, text);
drop function if exists public.check_abandoned_cart_sweep();
drop function if exists public.clear_unknown_sweep_intent(text);
drop function if exists public.note_sweep_attempt(uuid);
drop function if exists public.note_unknown_sweep_intent(text, text);
drop function if exists public.note_unknown_sweep_intent(text);
drop function if exists public.cancel_abandoned_retail_order(uuid, text);
drop function if exists public.run_abandoned_cart_sweep();
drop function if exists public.list_abandoned_retail_orders();
drop function if exists public.finish_abandoned_cart_sweep(uuid);
drop function if exists public.finish_abandoned_cart_sweep();
drop function if exists public.begin_abandoned_cart_sweep();

drop table if exists private.cart_sweep_run;
drop table if exists private.cart_sweep_lease;
drop table if exists private.cart_sweep;

alter table public.retail_orders drop column if exists sweep_attempts;
alter table public.retail_orders drop column if exists next_sweep_at;
alter table public.retail_orders drop column if exists unknown_since;

alter table private.backend_errors drop constraint if exists backend_errors_refund_status_check;
alter table private.backend_errors drop column if exists refund_status;
alter table private.backend_errors drop column if exists refund_id;
alter table private.backend_errors drop column if exists ack_note;
