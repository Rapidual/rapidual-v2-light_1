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

drop function if exists public.run_abandoned_cart_sweep();
drop function if exists public.list_abandoned_retail_orders();
drop function if exists public.finish_abandoned_cart_sweep();
drop function if exists public.begin_abandoned_cart_sweep();

drop table if exists private.cart_sweep_lease;
drop table if exists private.cart_sweep;
