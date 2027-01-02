-- Undoes 0150. Bags keep their own RPL tags. Which hamper each one was in is forgotten.
do $$
declare
  v_scan text := pg_get_functiondef('public.on_stop_scan()'::regprocedure);
  v_load text := pg_get_functiondef('public.load_bag(text)'::regprocedure);
  v_keep text := pg_get_functiondef('private.keep_bag_facts()'::regprocedure);
  v_ready text := pg_get_functiondef('public.scan_missing_bag(text)'::regprocedure);
begin
  execute replace(v_scan, 'select * into v_bag from bags where id = private.scanned_bag(new.tag_id, v_stop.order_id, v_stop.kind = ''laundry_pickup'');', 'select * into v_bag from bags where upper(tag_id) = upper(btrim(new.tag_id));');
  execute replace(v_load, 'where x.id = private.bag_for(p_tag);', 'where upper(x.tag_id) = upper(btrim(p_tag));');
  execute replace(v_keep, 'new.id := old.id; new.hamper := old.hamper;', 'new.id := old.id;');
  execute replace(v_ready, 'where (upper(tag_id) = upper(btrim(p_tag)) or bag ->> ''hamper'' = public.hamper_code(p_tag)) and', 'where upper(tag_id) = upper(btrim(p_tag)) and');
end;
$$;
drop trigger if exists bags_hamper_taken on public.bags;
drop function if exists private.bag_hamper_taken();
drop function if exists public.add_hampers(text[]);
drop function if exists public.take_hamper(uuid, text);
drop function if exists private.scanned_bag(text, uuid, boolean);
drop function if exists private.hamper_is_free(text);
drop function if exists private.bag_for(text);
drop function if exists private.show_hamper(text);
drop function if exists public.hamper_code(text);
drop index if exists public.bags_one_hamper;
alter table public.bags drop constraint if exists bags_hamper_shape;
alter table public.bags drop column if exists hamper;
drop table if exists public.hampers;
