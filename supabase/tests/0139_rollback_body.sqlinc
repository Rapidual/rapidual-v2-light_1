-- Undoes 0139. Forgets which messages notify-transactional has sent, so turn txn_notify off first.
drop function if exists public.txn_notice_held(text, text, uuid), public.claim_txn_notice(text, uuid), public.release_txn_notice(text);
drop table if exists private.txn_notices;
do $$
declare
  v_src text := pg_get_functiondef('private.founder_ops_kpis(date)'::regprocedure);
begin
  if position(' and o.ops_started_at is null' in v_src) > 0 then execute replace(v_src, ' and o.ops_started_at is null', ''); end if;
end;
$$;
do $$
declare
  v_src text := pg_get_functiondef('public.answer_shop_order(uuid, uuid, jsonb)'::regprocedure);
  v_added constant text := E'\n  if o.kind = ''same_day'' then raise exception ''We buy this one. It''''s in Same-day orders.'' using errcode = ''22023'', hint = ''said''; end if;';
begin
  if position(v_added in v_src) > 0 then execute replace(v_src, v_added, ''); end if;
end;
$$;
drop trigger if exists orders_end_links on public.orders;
drop trigger if exists shop_orders_end_links on public.shop_orders;
drop trigger if exists retail_orders_end_links on public.retail_orders;
drop function if exists private.end_tracking_links();
