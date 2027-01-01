-- 0130: Every step of an order, told once, shown as it happens, and in one log for Ops.
--
-- * Seven milestones, for laundry and store orders alike. Six were already sent from different places. Each is now marked with
--   its milestone and its order as it's written down, so nothing is sent twice and Ops can read them in one list.
-- * Three that nobody was told: a pickup is booked, a store order is in, and the laundry is clean. Each has its own switch in
--   Notifications, and none of them wakes anyone. A question about a swap can't be turned off, and never waits.
-- * The timeline is read from the scans, stops, and receipts themselves. A step nobody recorded has no time.
-- Off: app_settings 'order_updates'. Texts and email also need 'comms_engine'.

insert into public.app_settings (key, value) values ('order_updates', '{"enabled": false, "testers": []}'::jsonb) on conflict (key) do nothing;

alter table public.push_dispatches add column if not exists milestone text, add column if not exists order_id uuid;
create index if not exists push_dispatches_log on public.push_dispatches (created_at desc) where milestone is not null;
create index if not exists push_dispatches_order on public.push_dispatches (order_id) where order_id is not null;
comment on column public.push_dispatches.milestone is 'order_confirmed, store_purchased, substitution_needed, driver_en_route, at_washhq, ready_for_return, or delivered_with_photo. Null for anything else.';
create table if not exists private.update_resends (id bigint generated always as identity primary key, dedupe_key text not null, by_id uuid, at timestamptz not null default now());
alter table private.update_resends enable row level security;
revoke all on table private.update_resends from public, anon, authenticated;

alter table public.notification_choices drop constraint if exists notification_choices_muted_check;
alter table public.notification_choices add constraint notification_choices_muted_check check (muted <@ array['laundry.picked_up', 'laundry.at_washhq', 'laundry.out_for_return', 'laundry.delivered', 'laundry.driver_on_way', 'job.accepted', 'job.on_way', 'shop.on_way', 'shop.delivered', 'order.confirmed', 'order.bought', 'laundry.ready'] and array_position(muted, null) is null);
alter table public.notification_outbox drop constraint if exists notification_outbox_milestone_check;
alter table public.notification_outbox add constraint notification_outbox_milestone_check check (milestone in ('pickup_en_route', 'driver_arriving_soon', 'bags_picked_up', 'bags_scanned_washhq', 'washhq_washing_folding', 'out_for_delivery', 'delivered_with_pod', 'retail_item_substitution', 'post_delivery_48h_check', 'order_confirmed', 'store_purchased', 'ready_for_return'));

create or replace function private.milestone_of(p_event text, p_key text)
returns text language sql immutable set search_path = public
as $$
  select case
    when p_event in ('laundry.driver_on_way', 'laundry.out_for_return', 'job.on_way', 'shop.on_way') or p_key like 'shop-onway-%' then 'driver_en_route'
    when p_event = 'laundry.at_washhq' then 'at_washhq'
    when p_event in ('laundry.delivered', 'shop.delivered') or p_key like 'shop-delivered-%' then 'delivered_with_photo'
    when p_key like 'swap-%' then 'substitution_needed'
    when p_key like 'shop-confirmed-%' then 'store_purchased'
    when p_key like 'booked-%' or p_key like 'placed-%' then 'order_confirmed'
    when p_key like 'clean-%' or p_key like 'add-on-%' then 'ready_for_return' end;
$$;
/* The next 7 AM here, when it's 9 PM or later or not yet 7. Null in the day. The same hours send-push keeps. */
create or replace function private.after_quiet(p_now timestamptz)
returns timestamptz language sql stable set search_path = public
as $$ select case when t::time >= time '21:00' then (t::date + 1 + time '07:00') at time zone 'America/Los_Angeles' when t::time < time '07:00' then (t::date + time '07:00') at time zone 'America/Los_Angeles' end from (select p_now at time zone 'America/Los_Angeles' as t) x $$;

/* As each message is written down: which step it is, whose order, and if it should wait or stay off the phone. */
create or replace function private.mark_update()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_off text;
begin
  new.milestone := private.milestone_of(new.event, new.dedupe_key);
  if new.milestone is null then return new; end if;
  new.order_id := coalesce(new.order_id, substring(coalesce(new.url, '') from '^/(?:orders|shop/order)/([0-9a-f-]{36})$')::uuid, substring(new.dedupe_key from '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')::uuid);
  -- One with an event has its words, choices, and hours handled when it's sent.
  if new.event is not null or not private.switch_on('order_updates', new.user_id) then return new; end if;
  v_off := case new.milestone when 'order_confirmed' then 'order.confirmed' when 'store_purchased' then 'order.bought' when 'ready_for_return' then 'laundry.ready' end;
  if v_off is null then return new; end if;
  if exists (select 1 from public.notification_choices c where c.user_id = new.user_id and v_off = any (c.muted)) then
    new.delivered_at := now(); new.next_attempt_at := null; new.last_error := 'muted';
  elsif new.next_attempt_at is not null and private.after_quiet(now()) is not null then
    new.next_attempt_at := private.after_quiet(now());
  end if;
  return new;
exception when others then
  -- A message that can't be sorted still goes out.
  raise warning 'mark_update: % %', sqlstate, sqlerrm;
  return new;
end;
$$;
drop trigger if exists push_dispatches_mark on public.push_dispatches;
create trigger push_dispatches_mark before insert on public.push_dispatches for each row execute function private.mark_update();

/* The same step by text and email, for people who asked, once those are on. The dispatcher checks their choices and hours. */
create or replace function private.also_send()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_as text := case new.milestone when 'substitution_needed' then 'retail_item_substitution' when 'at_washhq' then 'bags_scanned_washhq' when 'delivered_with_photo' then 'delivered_with_pod'
    when 'driver_en_route' then case when new.event in ('laundry.driver_on_way', 'job.on_way') then 'pickup_en_route' else 'out_for_delivery' end else new.milestone end;
  v_facts jsonb := '{}';
begin
  if new.order_id is null or not public.comms_engine() or not private.switch_on('order_updates', new.user_id) then return null; end if;
  if new.milestone = 'substitution_needed' then
    select jsonb_build_object('originalItem', i.name, 'substituteItem', f.name) into v_facts from public.shop_swap_offers f join public.shop_order_items i on i.id = f.item_id where f.id::text = substring(new.dedupe_key from 6);
  end if;
  perform public.enqueue_customer_notification(new.user_id, new.order_id, v_as, c, v_facts) from unnest(array['sms', 'email']) c;
  return null;
exception when others then
  raise warning 'also_send: % %', sqlstate, sqlerrm;
  return null;
end;
$$;
drop trigger if exists push_dispatches_also on public.push_dispatches;
create trigger push_dispatches_also after insert on public.push_dispatches for each row when (new.milestone is not null) execute function private.also_send();
update public.push_dispatches set milestone = private.milestone_of(event, dedupe_key) where milestone is null and private.milestone_of(event, dedupe_key) is not null;

-- ── The three nobody was told ──────────────────────────────
create or replace function private.say_booked()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_at timestamp := new.scheduled_for at time zone 'America/Los_Angeles';
begin
  -- Only a pickup they booked themselves. Weekly pickups and "Pick up now" already say so.
  if new.user_id is null or new.user_id is distinct from auth.uid() or new.stage <> 'scheduled' or new.rewash_of is not null or not private.switch_on('order_updates', new.user_id) then return null; end if;
  perform private.tell(new.user_id, 'Your pickup is booked', to_char(v_at, 'FMDay, FMMonth FMDD') || coalesce(', ' || (select e ->> 'label' from public.app_settings s, jsonb_array_elements(s.value -> 'windows') e where s.key = 'pickup_windows' and (e ->> 'start')::time = v_at::time limit 1), '') || '. We''ll tell you when your driver is on the way.', '/orders/' || new.id, 'booked-' || new.id);
  return null;
exception when others then
  -- A booking stands whatever happens here.
  raise warning 'say_booked: % %', sqlstate, sqlerrm;
  return null;
end;
$$;
drop trigger if exists orders_say_booked on public.orders;
create trigger orders_say_booked after insert on public.orders for each row execute function private.say_booked();
create or replace function private.say_placed()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.user_id is not null and private.switch_on('order_updates', new.user_id) then
    perform private.tell(new.user_id, 'We have your order', 'We''ll buy it next, and tell you when it''s bought.', '/shop/order/' || new.id, 'placed-' || new.id);
  end if;
  return null;
exception when others then
  raise warning 'say_placed: % %', sqlstate, sqlerrm;
  return null;
end;
$$;
drop trigger if exists shop_orders_say_placed on public.shop_orders;
create trigger shop_orders_say_placed after update of state on public.shop_orders for each row when (new.kind = 'same_day' and new.state = 'placed' and old.state is distinct from 'placed') execute function private.say_placed();
create or replace function private.say_clean()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := (select o.user_id from public.orders o where o.id = new.order_id);
  v_offer jsonb;
begin
  if v_user is null or not private.switch_on('order_updates', v_user) then return null; end if;
  -- Someone who asked for offers may be about to hear the same thing with one in it.
  v_offer := private.add_on_for(v_user);
  if v_offer ->> 'order_id' = new.order_id::text and v_offer ->> 'kind' = 'laundry_return' and exists (select 1 from public.offer_choices c where c.user_id = v_user and c.push) then return null; end if;
  perform private.tell(v_user, 'Your laundry is clean', 'It''s folded and ready to come home. We''ll tell you when a driver has it.', '/orders/' || new.order_id, 'clean-' || new.order_id);
  return null;
exception when others then
  raise warning 'say_clean: % %', sqlstate, sqlerrm;
  return null;
end;
$$;
drop trigger if exists return_handoffs_say_clean on public.return_handoffs;
create trigger return_handoffs_say_clean after insert on public.return_handoffs for each row execute function private.say_clean();

create or replace function public.order_updates()
returns boolean language sql stable security definer set search_path = public
as $$ select auth.uid() is not null and private.switch_on('order_updates', auth.uid()) $$;

-- ── The timeline ───────────────────────────────────────────
create or replace function private.steps(p_keys text[], p_at timestamptz[], p_now integer, p_over boolean)
returns jsonb language sql immutable set search_path = public
as $$ select jsonb_agg(jsonb_build_object('key', p_keys[i], 'state', case when i - 1 < p_now or p_over then 'done' when i - 1 = p_now then 'now' else 'next' end, 'at', case when i - 1 <= p_now then p_at[i] end) order by i) from generate_subscripts(p_keys, 1) i $$;
create or replace function public.order_timeline(p_kind text, p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  o public.orders; s public.shop_orders;
  p public.stops; r public.stops;
  v_now integer; v_clean timestamptz;
begin
  if p_kind = 'laundry' then
    select * into o from public.orders where id = p_order;
    if o.id is null or auth.uid() is null or (o.user_id is distinct from auth.uid() and not public.is_admin()) then raise exception 'That order isn''t yours' using errcode = '42501'; end if;
    if not private.switch_on('order_updates', auth.uid()) then return jsonb_build_object('on', false); end if;
    select * into p from public.stops where order_id = p_order and kind = 'laundry_pickup' limit 1;
    select * into r from public.stops where order_id = p_order and kind = 'laundry_return' limit 1;
    -- Clean is every bag, not the first one.
    select max(e.at) into v_clean from (select b.id, min(x.created_at) filter (where x.to_status = 'ready') as at, bool_or(public.bag_custody_rank(b.custody) >= public.bag_custody_rank('ready')) as ok from public.bags b left join public.bag_events x on x.bag_id = b.id where b.order_id = p_order group by b.id) e having bool_and(e.ok);
    v_now := case when o.stage = 'delivered' then 6 when o.stage = 'driver_enroute_delivery' then 5 when o.stage in ('at_washhq', 'washing', 'folding', 'quality_check') then case when v_clean is not null then 4 else 3 end when o.stage = 'picked_up' then 2 when o.stage = 'driver_enroute_pickup' then 1 else 0 end;
    return jsonb_build_object('on', true, 'ended', false, 'steps', private.steps(array['booked', 'pickup_way', 'picked_up', 'at_washhq', 'clean', 'return_way', 'delivered'],
      array[o.created_at, p.departed_at, private.bags_at(p_order, 'picked_up'), private.bags_at(p_order, 'at_washhq'), v_clean, private.bags_at(p_order, 'out_for_delivery'), coalesce(r.completed_at, private.bags_at(p_order, 'delivered'))], v_now, o.stage = 'delivered'), 'photo', r.proof_photo_path is not null);
  elsif p_kind = 'store' then
    select * into s from public.shop_orders where id = p_order;
    if s.id is null or auth.uid() is null or (s.user_id is distinct from auth.uid() and not public.is_admin()) then raise exception 'That order isn''t yours' using errcode = '42501'; end if;
    if not private.switch_on('order_updates', auth.uid()) then return jsonb_build_object('on', false); end if;
    if s.state not in ('placed', 'confirmed') then return jsonb_build_object('on', true, 'ended', true, 'steps', '[]'::jsonb); end if;
    v_now := case when s.delivery = 'delivered' then 4 when s.delivery = 'on_the_way' then 3 when s.state = 'confirmed' then 2 when s.ops_started_at is not null then 1 else 0 end;
    return jsonb_build_object('on', true, 'ended', false, 'problem', coalesce(s.delivery = 'problem', false), 'asking', s.state = 'placed' and exists (select 1 from public.shop_swap_offers f where f.order_id = s.id and f.status = 'asked' and f.answer_by > now()),
      'steps', private.steps(array['placed', 'buying', 'bought', 'on_way', 'delivered'], array[s.placed_at, s.ops_started_at, case when s.state = 'confirmed' then s.closed_at end,
        (select max(t.completed_at) from public.stops t where t.shop_order_id = s.id and t.kind = 'retail_store_pickup' and t.status = 'completed'), s.delivered_at], v_now, coalesce(s.delivery = 'delivered', false)),
      'photo', exists (select 1 from public.stops t where t.shop_order_id = s.id and t.kind = 'retail_dropoff' and t.proof_photo_path is not null));
  end if;
  raise exception 'Unknown order' using errcode = '22023';
end;
$$;
create or replace function private.bags_at(p_order uuid, p_to public.bag_custody)
returns timestamptz language sql stable security definer set search_path = public
as $$ select min(e.created_at) from public.bag_events e join public.bags b on b.id = e.bag_id where b.order_id = p_order and e.to_status = p_to $$;

-- ── Ops: did it get there? ─────────────────────────────────
/* sent: Apple's service took it. seen: they opened it in the app. no_phone: nothing to send it to. */
create or replace function private.update_state(d public.push_dispatches)
returns text language sql stable security definer set search_path = public
as $$
  select case when exists (select 1 from public.notifications n where n.dedupe_key = d.dedupe_key and n.user_id = d.user_id and n.read) then 'seen'
    when d.last_error = 'muted' and d.delivered_at is not null then 'muted' when d.delivered_at is not null then 'sent'
    when not exists (select 1 from public.push_tokens t where t.user_id = d.user_id) then 'no_phone' when d.dead_at is not null then 'failed'
    when coalesce(d.next_attempt_at, d.not_before) > now() + interval '10 minutes' then 'waiting' when d.created_at < now() - interval '30 minutes' then 'failed' else 'sending' end;
$$;
create or replace function public.update_log(p_only text default 'trouble', p_find text default null)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_find text := lower(btrim(coalesce(p_find, '')));
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object('on', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'order_updates'), false),
    'counts', (select jsonb_build_object('day', count(*), 'trouble', count(*) filter (where x.st in ('failed', 'no_phone'))) from (select private.update_state(d) as st from public.push_dispatches d where d.milestone is not null and d.created_at > now() - interval '24 hours') x),
    'rows', coalesce((select jsonb_agg(to_jsonb(q) - 'rank' order by q.at desc) from (
      select d.dedupe_key as key, d.milestone, d.order_id, coalesce(d.title, '') as title, coalesce(d.body, '') as body, d.event, d.created_at as at, coalesce(p.full_name, 'Customer') as name, p.phone, private.update_state(d) as state, d.attempt_count as tries,
        case when d.last_error <> 'muted' then d.last_error end as error, coalesce(d.next_attempt_at, d.not_before) as next_at, (select count(*) from private.update_resends r where r.dedupe_key = d.dedupe_key) as resent,
        d.created_at > now() - interval '24 hours' and private.still_true(d) as can_resend
      from public.push_dispatches d left join public.profiles p on p.id = d.user_id
      where d.milestone is not null and d.created_at > now() - interval '7 days' and (v_find = '' or lower(coalesce(p.full_name, '')) like '%' || replace(replace(v_find, '%', ''), '_', '') || '%' or right(d.order_id::text, 4) = right(ltrim(v_find, '#'), 4))
        and (p_only = 'all' or private.update_state(d) in ('failed', 'no_phone'))
      order by d.created_at desc limit 100) q), '[]'));
end;
$$;
/* Whether saying it again would still be right. Nobody needs "on the way" after it's here. */
create or replace function private.still_true(d public.push_dispatches)
returns boolean language sql stable security definer set search_path = public
as $$
  select case d.milestone
    when 'substitution_needed' then exists (select 1 from public.shop_swap_offers f where f.id::text = substring(d.dedupe_key from 6) and f.status = 'asked' and f.answer_by > now())
    when 'delivered_with_photo' then true
    else not exists (select 1 from public.push_dispatches x where x.order_id = d.order_id and x.milestone is not null and x.created_at > d.created_at)
      and not exists (select 1 from public.orders o where o.id = d.order_id and o.stage = 'delivered') and not exists (select 1 from public.shop_orders s where s.id = d.order_id and (s.delivery = 'delivered' or s.state not in ('placed', 'confirmed'))) end;
$$;
create or replace function public.resend_update(p_key text)
returns text language plpgsql security definer set search_path = public
as $$
declare
  d public.push_dispatches;
  v_state text;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into d from public.push_dispatches where dedupe_key = p_key and milestone is not null for update;
  if d.dedupe_key is null then raise exception 'That message is gone.' using errcode = '22023', hint = 'said'; end if;
  v_state := private.update_state(d);
  if v_state in ('sent', 'seen') then raise exception 'It already got there.' using errcode = 'P0001', hint = 'said'; end if;
  if v_state = 'muted' then raise exception 'They turned these off. Call them if it can''t wait.' using errcode = 'P0001', hint = 'said'; end if;
  if v_state = 'no_phone' then raise exception 'They don''t have notifications on. Call them.' using errcode = 'P0001', hint = 'said'; end if;
  if v_state = 'sending' and d.created_at > now() - interval '2 minutes' then raise exception 'It''s going out now. Give it a minute.' using errcode = 'P0001', hint = 'said'; end if;
  if d.created_at < now() - interval '24 hours' or not private.still_true(d) then raise exception 'It isn''t true anymore, so we won''t send it.' using errcode = 'P0001', hint = 'said'; end if;
  update public.push_dispatches set dead_at = null, dead_acknowledged_at = coalesce(dead_acknowledged_at, case when dead_at is not null then now() end), attempt_count = 1, next_attempt_at = now(), not_before = null, push_attempted_at = null, request_id = null, last_error = null where dedupe_key = p_key;
  insert into private.update_resends (dedupe_key, by_id) values (p_key, auth.uid());
  return 'sending';
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.milestone_of(text, text)', 'private.after_quiet(timestamptz)', 'private.mark_update()', 'private.also_send()', 'private.say_booked()', 'private.say_placed()', 'private.say_clean()', 'private.steps(text[], timestamptz[], integer, boolean)', 'private.bags_at(uuid, public.bag_custody)', 'private.update_state(public.push_dispatches)', 'private.still_true(public.push_dispatches)',
    'public.order_updates()', 'public.order_timeline(text, uuid)', 'public.update_log(text, text)', 'public.resend_update(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['order_updates()', 'order_timeline(text, uuid)', 'update_log(text, text)', 'resend_update(text)'] loop execute format('grant execute on function public.%s to authenticated', f); end loop;
end;
$$;
