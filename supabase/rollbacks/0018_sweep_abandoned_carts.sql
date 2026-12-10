-- Manual rollback for 0018_sweep_abandoned_carts. Not applied by Supabase.

do $$
begin
  perform cron.unschedule(jobid)
  from cron.job
  where jobname = 'sweep-abandoned-carts';
exception
  when others then
    null;
end $$;

drop index if exists private.backend_errors_open_sweep_intent_uidx;
drop trigger if exists retail_orders_abandon_guard on public.retail_orders;
drop function if exists public.guard_retail_abandon_cancel();
drop function if exists public.check_abandoned_cart_sweep();
drop function if exists public.clear_unknown_sweep_intent(text);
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
