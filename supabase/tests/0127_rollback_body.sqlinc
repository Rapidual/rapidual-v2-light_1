-- Undoes 0127. Refunds already sent stay on the record. Their reason and who asked twice don't.
do $$
declare
  v_src text := pg_get_functiondef('public.refund_same_day_items(uuid, jsonb, text)'::regprocedure);
begin
  v_src := replace(v_src, E'  v_back := least(v_back, private.shop_left(p_order));\n  if v_back < 1 then raise exception ''Everything on this order has gone back already'' using errcode = ''P0001'', hint = ''amount''; end if;\n', '');
  execute replace(v_src, 'where r.order_id = p_order and r.reason = ''item''), 0)', 'where r.order_id = p_order), 0)');
end;
$$;
drop function if exists public.ops_room(), private.stop_due(public.stops), public.refund_same_day_amount(uuid, integer, text, text, uuid), private.shop_left(uuid), public.note_branch_places(jsonb);
drop index if exists private.shop_refunds_request;
alter table private.shop_refunds drop column if exists request_id, drop column if exists reason;
alter table public.stores drop column if exists placed;
delete from public.app_settings where key = 'ops_room';
