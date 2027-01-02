-- Undoes 0147. A bag still missing goes back on its order, so the order waits for it again. Close them all first if you can.
do $$
declare
  m record; b public.bags;
  v_scan text := pg_get_functiondef('public.refresh_ops_alerts(timestamptz)'::regprocedure);
  v_count text := pg_get_functiondef('public.ensure_bag_count(uuid, integer)'::regprocedure);
begin
  for m in select x.* from public.missing_bags x join public.orders o on o.id = x.order_id where x.status = 'open' and not x.held and o.stage not in ('driver_enroute_delivery', 'delivered') loop
    b := jsonb_populate_record(null::public.bags, m.bag);
    insert into public.bags select b.* on conflict do nothing;
  end loop;
  execute replace(v_scan, '(''low_rating'', ''plant_flag'', ''missing_bag'')', '(''low_rating'', ''plant_flag'')');
  v_count := replace(v_count, E'\n  v_top int;', '');
  v_count := replace(v_count, E'select greatest(v_have, coalesce((select max(seq) from bags where order_id = p_order), 0), coalesce((select max(seq) from missing_bags where order_id = p_order), 0)) into v_top;\n\n  ', '');
  execute replace(v_count, '(v_top + 1)..(v_top + p_count - v_have) loop', '(v_have + 1)..p_count loop');
end;
$$;
drop trigger if exists bags_turned_up on public.bags;
drop function if exists private.held_bag_turned_up();
drop function if exists public.order_missing_bags(uuid);
drop function if exists public.missing_bags_list();
drop function if exists public.scan_missing_bag(text);
drop function if exists public.missing_bag_returned(uuid);
drop function if exists public.close_missing_bag(uuid, boolean);
drop function if exists public.report_missing_bag(uuid, text);
drop function if exists private.settle_missing(uuid);
drop function if exists private.pull_bag(uuid);
drop function if exists private.recount_order(uuid);
drop function if exists private.bags_words(bigint);
delete from public.ops_alerts where kind = 'missing_bag';
alter table public.ops_alerts drop constraint if exists ops_alerts_kind_check;
alter table public.ops_alerts add constraint ops_alerts_kind_check check (kind in ('late_stop', 'stuck_driver', 'failed_payment', 'refund_mismatch', 'low_rating', 'plant_flag'));
alter table public.stop_scans drop constraint if exists stop_scans_bag_id_fkey;
alter table public.stop_scans add constraint stop_scans_bag_id_fkey foreign key (bag_id) references public.bags (id) on delete cascade;
drop table if exists public.missing_bags;
