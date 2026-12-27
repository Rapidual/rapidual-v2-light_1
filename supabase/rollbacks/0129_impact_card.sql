-- Undoes 0129. It only reads, so nothing is lost. Impact goes back to not counting a customer's own store orders as theirs.
do $$
declare
  v_src text := pg_get_functiondef('public.impact_metrics(uuid, uuid, date, date)'::regprocedure);
begin
  v_src := replace(v_src, 'coalesce(o.user_id, ro.user_id, so.user_id) as owner_id', 'coalesce(o.user_id, ro.user_id) as owner_id');
  execute replace(v_src, E'\n    left join public.shop_orders so on so.id = s.shop_order_id', '');
end;
$$;
drop function if exists public.impact_story(), public.impact_proof(date, date), private.shared_trips(date, date, uuid);
delete from public.app_settings where key = 'impact_card';
