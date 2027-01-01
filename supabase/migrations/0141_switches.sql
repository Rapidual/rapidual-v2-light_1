-- The switches, in Admin. Turning something on was SQL typed by hand into Supabase, with nothing to say what it needed first.
-- Now an admin sees each one, what it does, and what's missing. The server refuses to turn on one that isn't ready, and never refuses
-- to turn one off. Who changed what is kept. Nothing here is switched on.

create table if not exists private.switch_log (
  id bigint generated always as identity primary key,
  key text not null,
  was jsonb,
  now jsonb not null,
  by_id uuid not null,
  at timestamptz not null default now()
);
alter table private.switch_log enable row level security;
revoke all on private.switch_log from public, anon, authenticated;

/* The ones this screen has, in the order they can go on. `tries` is whether one person can have it first. `asks` is what only a person can check. */
create or replace function private.switch_list()
returns table (key text, sort integer, title text, says text, tries boolean, asks text) language sql immutable set search_path = public
as $$ values
  ('admin_console', 10, 'Admin console', 'Today on a map, every laundry order, refunds, and a day played back.', false, null::text),
  ('ops_room', 20, 'War room', 'Late stops, reports, and what needs someone now, on one screen.', true, null),
  ('order_help', 30, 'Ask about this order', 'A customer asks from their order. It lands in the war room with the order beside it.', true, 'Someone answers from 8 AM to 8 PM.'),
  ('order_updates', 40, 'Order messages', 'A message at each step, and a list of who got what.', true, 'A test notification has reached a real iPhone.'),
  ('saved_details', 50, 'Saved delivery details', 'Gate codes and drop-off choices, kept for next time.', true, null),
  ('bag_checks', 60, 'Every bag, into the car', 'A driver can''t start a return until every bag for it is scanned in.', true, 'Every driver has the January app. An older one can''t scan bags in, so it can''t start a return.'),
  ('impact_card', 70, 'Impact card on Home', 'Shared trips, miles, and CO₂, from measured routes only.', true, null),
  ('books', 80, 'Books', 'What each order made, and files for your accountant.', true, null),
  ('money_watch', 90, 'Money watch', 'Every ten minutes, a look at Stripe for holds and charges that don''t match ours.', true, null),
  ('same_day', 100, 'Same-Day Stores', 'The Shop tab: real stores, bought by us, home the same day.', true, 'Someone is buying whenever it''s open.'),
  ('buyer_queue', 110, 'Buyer list', 'Whoever buys sees every order in one list, by store.', true, null),
  ('building_portal', 120, 'Buildings', 'A front desk sees its building''s bags for the day.', true, 'The building''s manager has said yes.'),
  ('public_tracking_links', 130, 'Tracking links', 'A customer shares a link. Anyone with it can follow the delivery, no sign-in.', false, 'TRACKING_LINK_SECRET is set in Supabase, and the website has been built with its keys.'),
  ('link_tips', 140, 'Tips on tracking links', 'Whoever has the link can tip the driver on their own card.', false, 'The website has the publishable key that matches the server''s: both test, or both live.'),
  ('txn_notify', 150, 'Email for each step', 'Order confirmed, on the way, and delivered, by email and push.', false, 'The email keys are set in Supabase. Without them it only practices.'),
  ('founder_ops', 160, 'Founder digest', 'Yesterday''s numbers, written up from real orders.', false, null),
  ('retailer_ops', 170, 'Local store tools', 'A store adds items by barcode, sets holiday hours, and sees what it''s owed.', false, 'A local store has signed the seller terms.')
$$;

/* What the server can see is missing. Empty means it's ready. */
create or replace function private.switch_missing(p_key text)
returns text[] language sql stable security definer set search_path = public
as $$
  with has as (select s.key, coalesce(s.value -> 'enabled' = 'true', false) as all_on, coalesce(s.value -> 'enabled' = 'true', false) or (jsonb_typeof(s.value -> 'testers') = 'array' and s.value -> 'testers' <> '[]') as any_on from public.app_settings s where jsonb_typeof(s.value) = 'object')
  select coalesce(array_agg(m.what order by m.n), '{}') from (values
    (1, p_key in ('order_help', 'money_watch') and not exists (select 1 from has where key = 'ops_room' and any_on), 'Turn on the war room. This shows up in it.'),
    (2, p_key = 'impact_card' and not public.washhq_confirmed(), 'Set WashHQ''s real address. Until then there are no miles to show.'),
    (3, p_key = 'money_watch' and (select count(*) from vault.decrypted_secrets v where v.name in ('stripe_watch_url', 'stripe_watch_secret') and v.decrypted_secret <> '') < 2, 'Add stripe_watch_url and stripe_watch_secret to the Vault. docs/money-watch.md has how.'),
    (4, p_key = 'same_day' and not exists (select 1 from public.chains c where c.status = 'live'), 'Put one retailer on sale: a branch that''s been checked, and an item.'),
    (5, p_key = 'buyer_queue' and not exists (select 1 from has where key = 'same_day' and any_on), 'Turn on Same-Day Stores. It''s those orders.'),
    (6, p_key = 'building_portal' and not exists (select 1 from has where key = 'saved_details' and all_on), 'Turn on saved delivery details for everyone. That''s where residents pick the front desk.'),
    (7, p_key = 'building_portal' and not exists (select 1 from private.buildings b join private.building_members m on m.building_id = b.id where b.active), 'Add a building, and someone at its desk.'),
    (8, p_key = 'link_tips' and not public.public_tracking_links_enabled(), 'Turn on tracking links.')
  ) as m (n, off, what) where m.off
$$;

create or replace function private.switch_row(p_key text, p_user uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('key', l.key, 'title', l.title, 'says', l.says, 'tries', l.tries, 'asks', l.asks, 'missing', to_jsonb(private.switch_missing(l.key)),
    'state', case
      when l.key = 'link_tips' then case when public.public_tracking_links_enabled() and private.link_tips_on() then 'on' else 'off' end
      when s.value -> 'enabled' = 'true' then 'on'
      when jsonb_typeof(s.value -> 'testers') = 'array' and s.value -> 'testers' ? p_user::text then 'you'
      when jsonb_typeof(s.value -> 'testers') = 'array' and s.value -> 'testers' <> '[]' then 'some' else 'off' end,
    'testers', case when jsonb_typeof(s.value -> 'testers') = 'array' then jsonb_array_length(s.value -> 'testers') else 0 end,
    'changed', (select jsonb_build_object('at', g.at, 'by', coalesce(nullif(split_part(p.full_name, ' ', 1), ''), 'Someone')) from private.switch_log g left join public.profiles p on p.id = g.by_id where g.key = l.key order by g.id desc limit 1))
  from private.switch_list() l left join public.app_settings s on s.key = case l.key when 'link_tips' then 'public_tracking_links' else l.key end where l.key = p_key
$$;

create or replace function public.switch_board()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return (select jsonb_agg(private.switch_row(l.key, auth.uid()) order by l.sort) from private.switch_list() l);
end;
$$;

/* 'off' for everyone, 'you' to try it first, or 'on' for everyone. Off always works. */
create or replace function public.set_switch(p_key text, p_to text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  l record;
  v_row text := case p_key when 'link_tips' then 'public_tracking_links' else p_key end;
  v_was jsonb;
  v_now jsonb;
  v_missing text[];
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into l from private.switch_list() x where x.key = p_key;
  if l.key is null or p_to is null or p_to not in ('off', 'you', 'on') then raise exception 'That isn''t a switch.' using errcode = '22023', hint = 'said'; end if;
  if p_to = 'you' and not l.tries then raise exception 'This one is on for everyone, or off.' using errcode = '22023', hint = 'said'; end if;
  perform pg_advisory_xact_lock(hashtextextended('switch', 0));
  if p_to <> 'off' then
    v_missing := private.switch_missing(p_key);
    if cardinality(v_missing) > 0 then raise exception 'Not yet. %', array_to_string(v_missing, ' ') using errcode = '55000', hint = 'said'; end if;
  end if;
  insert into public.app_settings (key, value) values (v_row, '{"enabled": false}') on conflict (key) do nothing;
  select s.value into v_was from public.app_settings s where s.key = v_row for update;
  v_now := case when jsonb_typeof(v_was) = 'object' then v_was else '{}' end;
  if p_key = 'link_tips' then
    v_now := v_now || jsonb_build_object('tips', p_to = 'on');
  else
    v_now := v_now || jsonb_build_object('enabled', p_to = 'on');
    if l.tries then
      v_now := v_now || jsonb_build_object('testers', case when p_to = 'off' then '[]'::jsonb
        when p_to = 'you' then (case when jsonb_typeof(v_was -> 'testers') = 'array' then (v_was -> 'testers') - v_me::text else '[]' end) || to_jsonb(v_me::text)
        else coalesce(v_was -> 'testers', '[]') end);
    end if;
    -- Links go on without tips. Tips are money, so they're a switch of their own.
    if p_key = 'public_tracking_links' and p_to = 'on' and v_was -> 'enabled' is distinct from 'true' then v_now := v_now || '{"tips": false}'; end if;
    -- It has a switch inside for each way it sends.
    if p_key = 'txn_notify' and p_to = 'on' then v_now := '{"push": true, "email": true}' || v_now; end if;
  end if;
  if v_now is distinct from v_was then
    update public.app_settings set value = v_now where key = v_row;
    insert into private.switch_log (key, was, now, by_id) values (p_key, v_was, v_now, v_me);
  end if;
  return private.switch_row(p_key, v_me);
end;
$$;

revoke all on function private.switch_list(), private.switch_missing(text), private.switch_row(text, uuid), public.switch_board(), public.set_switch(text, text) from public, anon, authenticated;
grant execute on function public.switch_board(), public.set_switch(text, text) to authenticated;

-- A switch typed by hand as "true" in quotes stopped every screen that asked. Now it's just off.
create or replace function private.switch_on(p_key text, p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((select coalesce(s.value -> 'enabled' = 'true', false) or coalesce(s.value -> 'testers' ? p_user::text, false) from public.app_settings s where s.key = p_key), false) $$;

/* For the website: whether miles are being measured, from WashHQ's real address. It gives away nothing else. */
create or replace function public.measuring_miles()
returns boolean language sql stable security definer set search_path = public
as $$ select public.washhq_confirmed() $$;
revoke all on function public.measuring_miles() from public;
grant execute on function public.measuring_miles() to anon, authenticated, service_role;
