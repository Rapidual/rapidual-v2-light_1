-- 0147: A bag WashHQ can't find no longer holds the order.
--
-- The driver picked up three bags and WashHQ has two. Until now the order waited for the third, so two bags of clothes sat on a shelf.
-- Now WashHQ says it's missing. That bag comes off the order, and the rest are counted, charged, washed, and brought back as usual.
-- The customer hears about it in plain words, Ops gets it in Reports, and it stays on WashHQ's list until someone says it was found or it's lost.
--
-- * Found in time: it goes back on the order with its own tag and history, and is washed with the rest.
-- * Found after the others are packed for today or already home: it stays on the list until someone says the customer has it.
-- * The only bag left: nothing can go on without it, so the order waits, and the customer still hears.
--
-- A bag found after the count is free. They were charged for what was counted, and losing track of one was our doing.

create table if not exists public.missing_bags (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  bag_id uuid not null,
  tag_id text not null,
  seq integer not null,
  -- How many were picked up, and how many the customer had paid for when it went missing. Null when nothing was charged yet.
  of_bags integer not null,
  paid_bags integer,
  note text check (length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'found', 'lost')),
  -- The only bag. It never left the order, and the order waits for it.
  held boolean not null default false,
  -- Found too late to go back with the others.
  late boolean not null default false,
  returned_at timestamptz,
  -- The bag as it was, so finding it puts back the same one.
  bag jsonb not null,
  events jsonb not null default '[]'::jsonb,
  reported_by uuid references auth.users (id) on delete set null,
  reported_at timestamptz not null default now(),
  closed_by uuid references auth.users (id) on delete set null,
  closed_at timestamptz,
  check ((status = 'open') = (closed_at is null))
);
create unique index if not exists missing_bags_one_open on public.missing_bags (bag_id) where status = 'open';
create index if not exists missing_bags_order on public.missing_bags (order_id);
alter table public.missing_bags enable row level security;
revoke all on table public.missing_bags from public, anon, authenticated;
grant all on table public.missing_bags to service_role;

-- A scan is proof we took the bag. It stays when the bag comes off.
alter table public.stop_scans drop constraint if exists stop_scans_bag_id_fkey;
alter table public.stop_scans add constraint stop_scans_bag_id_fkey foreign key (bag_id) references public.bags (id) on delete set null;

alter table public.ops_alerts drop constraint if exists ops_alerts_kind_check;
alter table public.ops_alerts add constraint ops_alerts_kind_check check (kind in ('late_stop', 'stuck_driver', 'failed_payment', 'refund_mismatch', 'low_rating', 'plant_flag', 'missing_bag'));
do $$
declare
  v_scan text := pg_get_functiondef('public.refresh_ops_alerts(timestamptz)'::regprocedure);
  v_count text := pg_get_functiondef('public.ensure_bag_count(uuid, integer)'::regprocedure);
begin
  -- The regular scan closes what it no longer finds. It doesn't look for these, so a person closes them.
  if position('''missing_bag''' in v_scan) = 0 then
    if position('(''low_rating'', ''plant_flag'')' in v_scan) = 0 then raise exception 'refresh_ops_alerts is not the version this migration knows'; end if;
    execute replace(v_scan, '(''low_rating'', ''plant_flag'')', '(''low_rating'', ''plant_flag'', ''missing_bag'')');
  end if;
  -- With bag 2 of 3 missing, the next new one is bag 4. Bag 2's number is still its own, and bag 3 is here.
  if position('v_top' in v_count) = 0 then
    if position('(v_have + 1)..p_count loop' in v_count) = 0 or position(E'\n  i int;' in v_count) = 0 or position('v_custody := ''tagged'';' in v_count) = 0 then raise exception 'ensure_bag_count is not the version this migration knows'; end if;
    v_count := replace(v_count, E'\n  i int;', E'\n  i int;\n  v_top int;');
    v_count := replace(v_count, 'v_custody := ''tagged'';', E'select greatest(v_have, coalesce((select max(seq) from bags where order_id = p_order), 0), coalesce((select max(seq) from missing_bags where order_id = p_order), 0)) into v_top;\n\n  v_custody := ''tagged'';');
    v_count := replace(v_count, '(v_have + 1)..p_count loop', '(v_top + 1)..(v_top + p_count - v_have) loop');
    execute v_count;
  end if;
end;
$$;

create or replace function private.bags_words(n bigint)
returns text language sql immutable set search_path = ''
as $$ select n || case when n = 1 then ' bag' else ' bags' end $$;

/* Whether what's left is all clean, for dispatch. */
create or replace function private.recount_order(p_order uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_bags integer := (select count(*) from public.bags where order_id = p_order);
begin
  if v_bags = 0 then return; end if;
  if exists (select 1 from public.bags where order_id = p_order and public.bag_custody_rank(custody) < public.bag_custody_rank('ready')) then
    delete from public.return_handoffs where order_id = p_order;
  elsif not exists (select 1 from public.bags where order_id = p_order and custody <> 'ready') and private.switch_on('plant_station', auth.uid()) then
    insert into public.return_handoffs (order_id, bags, ready_by) values (p_order, v_bags, auth.uid()) on conflict (order_id) do update set bags = excluded.bags;
  end if;
end;
$$;
/* Takes the bag off its order, and keeps what it was. */
create or replace function private.pull_bag(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  m public.missing_bags;
begin
  select * into m from public.missing_bags where id = p_id;
  update public.missing_bags set held = false, bag = coalesce((select to_jsonb(b) from public.bags b where b.id = m.bag_id), bag),
    events = coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at) from public.bag_events e where e.bag_id = m.bag_id), events) where id = p_id;
  delete from public.bags where id = m.bag_id;
  perform private.recount_order(m.order_id);
end;
$$;

/* WashHQ looked, and it isn't there. */
create or replace function public.report_missing_bag(p_bag uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  b public.bags; o public.orders; m public.missing_bags;
  v_note text := nullif(btrim(p_note), '');
  v_left bigint; v_of bigint; v_name text; v_words text;
begin
  if not (public.is_washhq() or public.is_admin()) then raise exception 'Only WashHQ can say a bag is missing.' using errcode = '42501', hint = 'said'; end if;
  if length(v_note) > 500 then raise exception 'Keep the note under 500 letters.' using errcode = '22023', hint = 'said'; end if;
  select * into o from public.orders where id = (select order_id from public.bags where id = p_bag) for update;
  select * into m from public.missing_bags where bag_id = p_bag and status = 'open';
  if m.id is not null then return jsonb_build_object('id', m.id, 'held', m.held); end if;
  select * into b from public.bags where id = p_bag for update;
  if b.id is null then raise exception 'That bag isn''t on an order anymore.' using errcode = 'P0001', hint = 'said'; end if;
  if b.custody not in ('picked_up', 'at_washhq', 'counted', 'washing', 'ready') then
    raise exception '%', case when b.custody = 'tagged' then 'The driver hasn''t picked that bag up yet.' else 'That bag already went back.' end using errcode = 'P0001', hint = 'said';
  end if;
  select count(*) filter (where x.id <> b.id), count(*) into v_left, v_of from public.bags x where x.order_id = o.id;
  v_of := v_of + (select count(*) from public.missing_bags x where x.order_id = o.id and x.status <> 'found' and not x.held);
  select p.full_name into v_name from public.profiles p where p.id = o.user_id;
  insert into public.missing_bags (order_id, user_id, bag_id, tag_id, seq, of_bags, paid_bags, note, held, bag, reported_by)
    values (o.id, o.user_id, b.id, b.tag_id, b.seq, v_of, case when o.paid and coalesce(o.amount_cents, 0) > 0 then o.bag_count end, v_note, v_left = 0, to_jsonb(b), auth.uid()) returning * into m;
  if not m.held then perform private.pull_bag(m.id); end if;

  v_words := concat_ws(' ', 'WashHQ can''t find bag ' || b.seq || ' of ' || v_of || ' on laundry order #' || upper(right(o.id::text, 4)) || ', tag ' || b.tag_id || '.',
    case when m.held then 'It''s the only bag, so the order is waiting.' else 'The rest are going ahead.' end, v_note);
  perform private.ops_upsert_alert('missing:' || m.id, 'missing_bag', 'other', v_words, o.id, null, null, null, null, v_name);
  perform private.tell(p.id, 'A bag is missing', v_words, '/reports', 'missing-' || m.id || '-' || p.id) from public.profiles p where p.is_admin and p.id is distinct from auth.uid();
  perform private.tell(o.user_id, 'We''re looking for one of your bags', case when m.held
      then 'We picked up your bag and can''t find it right now. We''re looking, and we''ll tell you as soon as we know.' || case when m.paid_bags is null then ' You haven''t been charged.' else '' end
      else 'We have ' || v_left || ' of your ' || private.bags_words(v_of) || '. ' || case when v_left = 1 then 'That one is' else 'Those are' end || ' going ahead while we look for the other.' || case when m.paid_bags is null then ' You only pay for the bags we count.' else '' end end,
    '/orders/' || o.id, 'missing-' || m.id);
  return jsonb_build_object('id', m.id, 'held', m.held);
end;
$$;

/* Nothing left to look for, and nothing left to wash: the order is over. Money already taken is for a person to give back. */
create or replace function private.settle_missing(p_order uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  m record;
begin
  if exists (select 1 from public.bags b where b.order_id = p_order and not exists (select 1 from public.missing_bags x where x.bag_id = b.id and x.held and x.status = 'lost')) then
    for m in select id from public.missing_bags where order_id = p_order and held and status = 'lost' loop perform private.pull_bag(m.id); end loop;
  elsif not exists (select 1 from public.missing_bags where order_id = p_order and status = 'open') then
    if exists (select 1 from public.orders where id = p_order and not coalesce(paid, false)) then perform private.remove_order(p_order);
    else delete from public.stops where order_id = p_order and kind = 'laundry_return' and status = 'pending'; end if;
  end if;
end;
$$;

/* Found, or lost. A lost one can still turn up. */
create or replace function public.close_missing_bag(p_id uuid, p_found boolean)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  m public.missing_bags; o public.orders; b public.bags;
  v_late boolean := false;
begin
  if not (public.is_washhq() or public.is_admin()) then raise exception 'Only WashHQ can close this.' using errcode = '42501', hint = 'said'; end if;
  if p_found is null then raise exception 'Say if it was found' using errcode = '22023'; end if;
  select * into o from public.orders where id = (select order_id from public.missing_bags where id = p_id) for update;
  select * into m from public.missing_bags where id = p_id for update;
  if m.id is null then raise exception 'That one isn''t on the list anymore.' using errcode = 'P0001', hint = 'said'; end if;
  if m.status = (case when p_found then 'found' else 'lost' end) then return jsonb_build_object('status', m.status, 'late', m.late); end if;
  if m.status = 'found' then raise exception 'That bag was already found.' using errcode = 'P0001', hint = 'said'; end if;

  if p_found and not m.held then
    -- The others are home, on their way, or packed for today. They don't wait.
    v_late := not exists (select 1 from public.bags x where x.order_id = o.id)
      or exists (select 1 from public.bags x where x.order_id = o.id and x.custody in ('out_for_delivery', 'delivered'))
      or (not exists (select 1 from public.bags x where x.order_id = o.id and x.custody <> 'ready')
        and exists (select 1 from public.stops s where s.order_id = o.id and s.kind = 'laundry_return' and s.service_date <= (now() at time zone 'America/Los_Angeles')::date));
    if not v_late then
      b := jsonb_populate_record(null::public.bags, m.bag);
      b.custody := case when o.counted_at is null then 'at_washhq' else 'counted' end;
      b.custody_at := now();
      insert into public.bags select b.*;
      insert into public.bag_events select * from jsonb_populate_recordset(null::public.bag_events, m.events);
      insert into public.bag_events (bag_id, from_status, to_status, actor_id, note) values (b.id, (m.bag ->> 'custody')::public.bag_custody, b.custody, auth.uid(), 'found');
      update public.stop_scans x set bag_id = b.id from public.stops s where s.id = x.stop_id and s.order_id = o.id and x.tag_id = m.tag_id and x.bag_id is null;
      perform private.recount_order(o.id);
    end if;
  end if;
  update public.missing_bags set status = case when p_found then 'found' else 'lost' end, late = v_late, closed_by = auth.uid(), closed_at = now() where id = m.id;
  -- After it's closed, so the bag moving in doesn't close it a second time.
  if p_found and m.held then update public.bags set custody = 'at_washhq' where id = m.bag_id and custody = 'picked_up'; end if;
  update public.ops_alerts set status = 'resolved', resolved_at = now(), resolved_by = 'admin', updated_at = now() where fingerprint = 'missing:' || m.id and status = 'open';
  if m.user_id is not null and p_found then
    perform private.tell(m.user_id, 'We found your bag', case when v_late then 'We''ll wash it and call you about bringing it back. There''s no extra charge.'
      when m.held then 'It''s at WashHQ, and your order is moving again.'
      else 'It''s back with the rest of your order.' || case when o.counted_at is not null then ' There''s no extra charge.' else '' end end,
      case when o.id is null then '/notifications' else '/orders/' || o.id end, 'missing-found-' || m.id);
  elsif m.user_id is not null then
    perform private.tell(m.user_id, 'We couldn''t find your bag', 'We''re sorry. We''ll call you to make it right. You can reach us from Help any time.', '/notifications', 'missing-lost-' || m.id);
  end if;
  if m.order_id is not null then perform private.settle_missing(m.order_id); end if;
  return jsonb_build_object('status', case when p_found then 'found' else 'lost' end, 'late', v_late);
end;
$$;

/* The customer has it. */
create or replace function public.missing_bag_returned(p_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not (public.is_washhq() or public.is_admin()) then raise exception 'Only WashHQ can close this.' using errcode = '42501', hint = 'said'; end if;
  update public.missing_bags set returned_at = coalesce(returned_at, now()) where id = p_id and status = 'found' and late;
  if not found then raise exception 'That one isn''t on the list anymore.' using errcode = 'P0001', hint = 'said'; end if;
end;
$$;

/* Someone scanned a bag that was off its order. That's finding it. Null when it isn't one of these. */
create or replace function public.scan_missing_bag(p_tag text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if not (public.is_washhq() or public.is_admin()) then raise exception 'WashHQ only' using errcode = '42501'; end if;
  select id into v_id from public.missing_bags where upper(tag_id) = upper(btrim(p_tag)) and not held and status in ('open', 'lost') order by reported_at desc limit 1;
  if v_id is null then return null; end if;
  return public.close_missing_bag(v_id, true);
end;
$$;
/* The only bag was missing, and here it is on the bench. */
create or replace function private.held_bag_turned_up()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  select id into v_id from public.missing_bags where bag_id = new.id and held and status = 'open';
  if v_id is not null and (public.is_washhq() or public.is_admin()) then perform public.close_missing_bag(v_id, true); end if;
  return null;
end;
$$;
drop trigger if exists bags_turned_up on public.bags;
create trigger bags_turned_up after update of custody on public.bags for each row when (old.custody = 'picked_up' and new.custody = 'at_washhq') execute function private.held_bag_turned_up();

/* What's still to look for, and what was found too late and isn't home yet. Only an admin sees the phone number. */
create or replace function public.missing_bags_list()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_washhq() or public.is_admin()) then raise exception 'WashHQ only' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'order_id', m.order_id, 'bag_id', m.bag_id, 'tag', m.tag_id, 'seq', m.seq, 'of', m.of_bags, 'paid_bags', m.paid_bags, 'note', m.note, 'held', m.held, 'late', m.late, 'status', m.status,
      'at', m.reported_at, 'name', p.full_name, 'phone', case when public.is_admin() then p.phone end) order by m.reported_at)
    from public.missing_bags m left join public.profiles p on p.id = m.user_id
    where m.status = 'open' or (m.status = 'found' and m.late and m.returned_at is null)), '[]');
end;
$$;
/* Theirs, on their order. Nothing staff wrote down. */
create or replace function public.order_missing_bags(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'seq', m.seq, 'of', m.of_bags, 'status', m.status, 'late', m.late, 'held', m.held, 'charged', m.paid_bags is not null, 'back', m.returned_at is not null) order by m.reported_at)
    from public.missing_bags m where m.order_id = p_order and (m.user_id = auth.uid() or public.is_admin())), '[]');
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.bags_words(bigint)', 'private.pull_bag(uuid)', 'private.recount_order(uuid)', 'private.settle_missing(uuid)', 'private.held_bag_turned_up()',
    'public.report_missing_bag(uuid, text)', 'public.close_missing_bag(uuid, boolean)', 'public.missing_bag_returned(uuid)', 'public.scan_missing_bag(text)', 'public.missing_bags_list()', 'public.order_missing_bags(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f like 'public.%' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end;
$$;
