-- 0150: The real bags. Each hamper has one code printed on it for good, like "RPD 4K7Q 9M", as a QR code with the same letters under it.
--
-- Until now a code belonged to an order: RPL-7KQ4WMXR-B1, on the customer's phone. A hamper's code belongs to the hamper. So scanning one at
-- pickup says "this hamper is bag 2 of this order," and from then on either code finds that bag. When it's delivered, the hamper is free for
-- the next order. The old codes work exactly as they did.
--
-- * Case, spaces, and dashes don't matter, and a code inside a web address is found too.
-- * One hamper is one bag. On an order already, it can't go on a second one.
-- * `hampers` is the list of codes we printed. While it's empty, any code in the right shape is taken, so nobody is stuck at a door on the
--   first day. Once the list is in, a code that isn't on it is refused.

create table if not exists public.hampers (
  code text primary key check (code ~ '^RPD[0-9A-Z]{6}$'),
  added_at timestamptz not null default now(),
  retired_at timestamptz
);
alter table public.hampers enable row level security;
revoke all on table public.hampers from public, anon, authenticated;
grant all on table public.hampers to service_role;

alter table public.bags add column if not exists hamper text;
alter table public.bags drop constraint if exists bags_hamper_shape;
alter table public.bags add constraint bags_hamper_shape check (hamper ~ '^RPD[0-9A-Z]{6}$');
create unique index if not exists bags_one_hamper on public.bags (hamper) where hamper is not null and custody <> 'delivered';

/* "rpd-4k7q 9m" is RPD4K7Q9M. Null when it isn't a hamper's code. packages/shared/src/hamper.ts does the same on the phone. */
create or replace function public.hamper_code(p_raw text)
returns text language sql immutable set search_path = ''
as $$
  select case
    when c.bare ~ '^RPD[0-9A-Z]{6}$' then c.bare
    else 'RPD' || replace(replace(substring(upper(p_raw) from '(?:^|[^0-9A-Z])RPD[ _-]*([0-9A-Z]{4}[ _-]*[0-9A-Z]{2})(?![0-9A-Z])'), ' ', ''), '-', '') end
  from (select pg_catalog.regexp_replace(upper(p_raw), '[^0-9A-Z]', '', 'g') as bare) c
$$;
create or replace function private.show_hamper(p_code text)
returns text language sql immutable set search_path = ''
as $$ select substr(p_code, 1, 3) || ' ' || substr(p_code, 4, 4) || ' ' || substr(p_code, 8) $$;

/* The bag a code is on right now. A hamper that went home isn't on one. */
create or replace function private.bag_for(p_code text)
returns uuid language sql stable security definer set search_path = public
as $$
  select case when public.hamper_code(p_code) is null then (select b.id from public.bags b where upper(b.tag_id) = upper(btrim(p_code)))
    else (select b.id from public.bags b where b.hamper = public.hamper_code(p_code) and b.custody <> 'delivered') end
$$;
/* Says no, in words, when a hamper can't go on a new bag. */
create or replace function private.hamper_is_free(p_code text)
returns void language plpgsql stable security definer set search_path = public
as $$
declare
  v_order uuid;
begin
  if exists (select 1 from public.hampers) and not exists (select 1 from public.hampers h where h.code = p_code and h.retired_at is null) then
    raise exception 'We don''t know bag %. Check the code under the square and type it again.', private.show_hamper(p_code) using errcode = 'P0001', hint = 'said';
  end if;
  select b.order_id into v_order from public.bags b where b.id = private.bag_for(p_code);
  if v_order is not null then
    raise exception 'Bag % is already in use on order #%. Check the code, or call us.', private.show_hamper(p_code), upper(right(v_order::text, 4)) using errcode = 'P0001', hint = 'said';
  end if;
  if exists (select 1 from public.missing_bags m where m.status = 'open' and m.bag ->> 'hamper' = p_code) then
    raise exception 'We''ve been looking for bag %. Bring it to WashHQ, and use another one here.', private.show_hamper(p_code) using errcode = 'P0001', hint = 'said';
  end if;
end;
$$;

/* A driver's scan. At pickup, a new hamper becomes the next bag on the order. */
create or replace function private.scanned_bag(p_code text, p_order uuid, p_pickup boolean)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_code text := public.hamper_code(p_code);
  v_bag uuid := private.bag_for(p_code);
begin
  if v_code is null or v_bag is not null and (select b.order_id from public.bags b where b.id = v_bag) = p_order then return v_bag; end if;
  if not p_pickup then
    if v_bag is not null then return v_bag; end if;
    raise exception 'Bag % isn''t on this order. Check the code under the square.', private.show_hamper(v_code) using errcode = 'P0001', hint = 'said';
  end if;
  perform private.hamper_is_free(v_code);
  select b.id into v_bag from public.bags b where b.order_id = p_order and b.custody = 'tagged' and b.hamper is null order by b.seq limit 1 for update;
  if v_bag is null then
    raise exception 'Every bag on this order is already scanned. If they left one more, take it, and WashHQ adds it at the count.' using errcode = 'P0001', hint = 'said';
  end if;
  update public.bags set hamper = v_code where id = v_bag;
  return v_bag;
end;
$$;

do $$
declare
  v_scan text := pg_get_functiondef('public.on_stop_scan()'::regprocedure);
  v_load text := pg_get_functiondef('public.load_bag(text)'::regprocedure);
  v_keep text := pg_get_functiondef('private.keep_bag_facts()'::regprocedure);
  v_ready text := pg_get_functiondef('public.scan_missing_bag(text)'::regprocedure);
begin
  if position('private.scanned_bag' in v_scan) = 0 then
    if position('select * into v_bag from bags where upper(tag_id) = upper(btrim(new.tag_id));' in v_scan) = 0 then raise exception 'on_stop_scan is not the version this migration knows'; end if;
    execute replace(v_scan, 'select * into v_bag from bags where upper(tag_id) = upper(btrim(new.tag_id));', 'select * into v_bag from bags where id = private.scanned_bag(new.tag_id, v_stop.order_id, v_stop.kind = ''laundry_pickup'');');
  end if;
  if position('private.bag_for' in v_load) = 0 then
    if position('where upper(x.tag_id) = upper(btrim(p_tag));' in v_load) = 0 then raise exception 'load_bag is not the version this migration knows'; end if;
    execute replace(v_load, 'where upper(x.tag_id) = upper(btrim(p_tag));', 'where x.id = private.bag_for(p_tag);');
  end if;
  -- Which hamper it is comes from a scan, and nothing a phone writes.
  if position('new.hamper := old.hamper;' in v_keep) = 0 then
    if position('new.id := old.id;' in v_keep) = 0 then raise exception 'keep_bag_facts is not the version this migration knows'; end if;
    execute replace(v_keep, 'new.id := old.id;', 'new.id := old.id; new.hamper := old.hamper;');
  end if;
  if position('public.hamper_code' in v_ready) = 0 then
    if position('where upper(tag_id) = upper(btrim(p_tag)) and' in v_ready) = 0 then raise exception 'scan_missing_bag is not the version this migration knows'; end if;
    execute replace(v_ready, 'where upper(tag_id) = upper(btrim(p_tag)) and', 'where (upper(tag_id) = upper(btrim(p_tag)) or bag ->> ''hamper'' = public.hamper_code(p_tag)) and');
  end if;
end;
$$;

/* A missing bag comes back to its order. If its hamper has gone to someone else since, it comes back without one. */
create or replace function private.bag_hamper_taken()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and current_user in ('authenticated', 'anon') then new.hamper := null; end if;
  if new.hamper is not null and private.bag_for(new.hamper) is not null then new.hamper := null; end if;
  return new;
end;
$$;
drop trigger if exists bags_hamper_taken on public.bags;
create trigger bags_hamper_taken before insert on public.bags for each row execute function private.bag_hamper_taken();

/* On the bench with an order open: a hamper nobody has scanned goes on a bag that has none, or it's one more than we knew about.
   Until the count. After that the customer has been charged, so another bag is a new conversation. */
create or replace function public.take_hamper(p_order uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_code text := public.hamper_code(p_code);
  o public.orders; b public.bags;
  v_added boolean := false;
begin
  if not (public.is_washhq() or public.is_admin()) then raise exception 'WashHQ only' using errcode = '42501'; end if;
  if v_code is null then raise exception 'That isn''t a bag code. It looks like RPD 4K7Q 9M.' using errcode = 'P0001', hint = 'said'; end if;
  select * into o from public.orders where id = p_order for update;
  if o.id is null then raise exception 'That order is gone.' using errcode = 'P0001', hint = 'said'; end if;
  perform private.hamper_is_free(v_code);
  if not exists (select 1 from public.bags x where x.order_id = p_order and x.custody <> 'tagged') then raise exception 'The driver hasn''t picked this order up yet.' using errcode = 'P0001', hint = 'said'; end if;
  select * into b from public.bags x where x.order_id = p_order and x.hamper is null and x.custody in ('picked_up', 'at_washhq') order by (x.custody = 'picked_up') desc, x.seq limit 1 for update;
  if b.id is null then
    if o.counted_at is not null or exists (select 1 from public.bags x where x.order_id = p_order and x.custody not in ('tagged', 'picked_up', 'at_washhq')) then
      raise exception 'This order is already counted. Set that bag aside and call us.' using errcode = 'P0001', hint = 'said';
    end if;
    perform public.ensure_bag_count(p_order, (select count(*)::integer + 1 from public.bags x where x.order_id = p_order));
    select * into b from public.bags x where x.order_id = p_order order by x.seq desc limit 1 for update;
    v_added := true;
  end if;
  update public.bags set hamper = v_code, custody = case when custody = 'picked_up' then 'at_washhq'::public.bag_custody else custody end where id = b.id;
  return jsonb_build_object('bag_id', b.id, 'seq', b.seq, 'added', v_added, 'bags', (select count(*) from public.bags x where x.order_id = p_order));
end;
$$;

/* The codes we printed, any way they're written. Running it again is fine. Says how many are new, and which ones aren't codes. */
create or replace function public.add_hampers(p_codes text[])
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_bad text[] := (select array_agg(c) from unnest(p_codes) c where public.hamper_code(c) is null);
  v_new integer;
begin
  if not (public.is_admin() or coalesce(auth.role(), '') not in ('authenticated', 'anon')) then raise exception 'Only an admin can add bag codes.' using errcode = '42501', hint = 'said'; end if;
  insert into public.hampers (code) select distinct public.hamper_code(c) from unnest(p_codes) c where public.hamper_code(c) is not null on conflict (code) do nothing;
  get diagnostics v_new = row_count;
  return jsonb_build_object('added', v_new, 'total', (select count(*) from public.hampers), 'not_codes', coalesce(to_jsonb(v_bad), '[]'));
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.show_hamper(text)', 'private.bag_for(text)', 'private.hamper_is_free(text)', 'private.scanned_bag(text, uuid, boolean)', 'private.bag_hamper_taken()', 'public.hamper_code(text)', 'public.take_hamper(uuid, text)', 'public.add_hampers(text[])'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f like 'public.%' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
  grant execute on function public.add_hampers(text[]) to service_role;
  grant execute on function public.hamper_code(text) to service_role;
end;
$$;
