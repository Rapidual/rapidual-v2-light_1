-- 0133: Nobody sees or changes what isn't theirs, and nobody's money gets stuck without us knowing.
--
-- Locks. No switch, because these close holes:
-- * A driver could point their own stop at anyone's store order, and could type when a stop was accepted or finished, which is what
--   the pay guarantee is worked out from. The server keeps all of that now.
-- * A driver could read a customer's name, address, photos, and messages forever. Now it's until two days after the stop is done.
-- * Anyone signed in could rate someone else's order, ask if someone owes us money, and read every setting, with testers' account ids
--   and the limits that catch fraud.
-- * A customer could backdate an order and rewrite its ZIP and driver.
-- * Any file of any size could go in the photo bucket.
-- * Functions only the server needs could be called by anyone, and visitors had table rights they never use.
--
-- The money watch. Off: app_settings 'money_watch'.
-- * Every ten minutes the server asks Stripe about each hold, charge, and refund that could be stuck, and writes down what it said.
--   What doesn't match shows in the war room, with what to do.

insert into public.app_settings (key, value) values ('money_watch', '{"enabled": false, "testers": []}'::jsonb) on conflict (key) do nothing;

-- ── Stops ──────────────────────────────────────────────────
-- These four look at who is writing. Someone writing to a table directly is 'authenticated'. One of our own functions, which has
-- already checked them, isn't.
create or replace function private.keep_stop_facts()
returns trigger language plpgsql set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') or public.is_admin() then return new; end if;
  if (new.id, new.shop_order_id, new.store_id) is distinct from (old.id, old.shop_order_id, old.store_id) then raise exception 'Only an admin can change what a stop is for'; end if;
  -- A photo from their own folder. Anyone who can see the stop can open what this names.
  if new.proof_photo_path is distinct from old.proof_photo_path and (new.proof_photo_path is null or split_part(new.proof_photo_path, '/', 1) <> auth.uid()::text or position('..' in new.proof_photo_path) > 0) then raise exception 'That photo isn''t yours'; end if;
  new.created_at := old.created_at;
  new.notes := old.notes;
  -- Whoever sets these is the server. Finishing a stop sets its own time.
  new.arrived_at := old.arrived_at;
  new.departed_at := old.departed_at;
  if new.status is not distinct from old.status then new.completed_at := old.completed_at; end if;
  return new;
end;
$$;
-- First by name, so the rules after it still set their own times.
drop trigger if exists stops_a_keep_facts on public.stops;
create trigger stops_a_keep_facts before update on public.stops for each row execute function private.keep_stop_facts();

/* Theirs while it's open, and for two days after, for a problem at the door. */
create or replace function private.stop_is_fresh(p_status public.stop_status, p_completed timestamptz, p_day date)
returns boolean language sql stable set search_path = public
as $$ select case when p_status in ('completed', 'exception') then coalesce(p_completed, p_day::timestamp at time zone 'America/Los_Angeles') > now() - interval '48 hours' else true end $$;
create or replace function public.driver_assigned_to_order(p_order uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.stops s where s.order_id = p_order and s.assigned_driver_id = auth.uid() and private.stop_is_fresh(s.status, s.completed_at, s.service_date)) $$;
create or replace function public.driver_assigned_to_retail(p_retail uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.stops s where s.retail_order_id = p_retail and s.assigned_driver_id = auth.uid() and private.stop_is_fresh(s.status, s.completed_at, s.service_date)) $$;
create or replace function public.is_my_stop(p_driver uuid, p_status public.stop_status, p_completed timestamptz, p_day date)
returns boolean language sql stable security definer set search_path = public
as $$ select p_driver = auth.uid() and private.stop_is_fresh(p_status, p_completed, p_day) $$;
revoke all on function public.is_my_stop(uuid, public.stop_status, timestamptz, date) from public;
grant execute on function public.is_my_stop(uuid, public.stop_status, timestamptz, date) to anon, authenticated;
drop policy if exists "read stops" on public.stops;
create policy "read stops" on public.stops for select using (
  public.is_admin() or public.is_my_stop(assigned_driver_id, status, completed_at, service_date)
  or (order_id is not null and exists (select 1 from public.orders o where o.id = stops.order_id and o.user_id = auth.uid()))
  or (retail_order_id is not null and exists (select 1 from public.retail_orders r where r.id = stops.retail_order_id and r.user_id = auth.uid())));

/* WashHQ needs whose bag it is and when it goes back, not the stop. A stop has the address and the gate code in its note. */
create or replace function public.plant_names()
returns table (order_id uuid, name text, back_on date, back_with text) language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_washhq() or public.is_admin()) then raise exception 'WashHQ only' using errcode = '42501'; end if;
  return query select o.id, p.full_name, r.service_date, r.driver from public.orders o join public.profiles p on p.id = o.user_id
      left join lateral (select s.service_date, split_part(d.full_name, ' ', 1) as driver from public.stops s left join public.profiles d on d.id = s.assigned_driver_id where s.order_id = o.id and s.kind = 'laundry_return' order by s.service_date desc limit 1) r on true
    where nullif(btrim(p.full_name), '') is not null and (exists (select 1 from public.bags b where b.order_id = o.id and b.custody not in ('delivered')) or exists (select 1 from public.stops s where s.order_id = o.id and s.service_date > (now() at time zone 'America/Los_Angeles')::date - 14));
end;
$$;
revoke all on function public.plant_names() from public, anon;
grant execute on function public.plant_names() to authenticated;

-- ── Orders, bags, and ratings ──────────────────────────────
create or replace function private.keep_order_facts()
returns trigger language plpgsql set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') or public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.created_at := now(); new.updated_at := now(); new.driver := null;
    return new;
  end if;
  new.id := old.id; new.created_at := old.created_at; new.driver := old.driver; new.zip := old.zip; new.rush := old.rush; new.updated_at := now(); new.subscription_id := old.subscription_id;
  -- Once a driver has the bags, the day and the door are Ops's to change.
  if old.stage not in ('scheduled', 'driver_enroute_pickup') then new.scheduled_for := old.scheduled_for; new.address_id := old.address_id; new.route_id := old.route_id; end if;
  return new;
end;
$$;
drop trigger if exists orders_a_keep_facts on public.orders;
create trigger orders_a_keep_facts before insert or update on public.orders for each row execute function private.keep_order_facts();

create or replace function private.keep_bag_facts()
returns trigger language plpgsql set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then new.id := old.id; new.created_at := old.created_at; new.custody_at := old.custody_at; end if;
  return new;
end;
$$;
drop trigger if exists bags_a_keep_facts on public.bags;
create trigger bags_a_keep_facts before update on public.bags for each row execute function private.keep_bag_facts();

create or replace function private.rated_by_owner()
returns trigger language plpgsql set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if not exists (select 1 from public.orders o where o.id = new.order_id and o.user_id = auth.uid() and o.stage = 'delivered') then raise exception 'You can rate an order once it''s home.' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' then new.id := old.id; new.order_id := old.order_id; end if;
  new.created_at := case when tg_op = 'UPDATE' then old.created_at else now() end;
  return new;
end;
$$;
drop trigger if exists ratings_a_owner on public.ratings;
create trigger ratings_a_owner before insert or update on public.ratings for each row execute function private.rated_by_owner();

-- ── Settings, functions, and files ─────────────────────────
drop policy if exists "read app settings" on public.app_settings;
drop policy if exists "read laundry payment settings" on public.app_settings;
drop policy if exists "read what the app needs" on public.app_settings;
create policy "read what the app needs" on public.app_settings for select to authenticated using (key = 'pickup_windows' or public.is_admin());

-- What's taken away here is written down, so undoing this puts back exactly that.
create table if not exists private.locks_undo (id bigint generated always as identity primary key, stmt text not null unique);
alter table private.locks_undo enable row level security;
revoke all on table private.locks_undo from public, anon, authenticated;
create or replace function private.lock_function(p_fn regprocedure, p_roles text[])
returns void language plpgsql set search_path = public
as $$
declare
  v_role text;
begin
  foreach v_role in array p_roles loop
    if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = p_fn and a.privilege_type = 'EXECUTE' and a.grantee = case v_role when 'public' then 0 else (select r.oid from pg_roles r where r.rolname = v_role) end) then
      insert into private.locks_undo (stmt) values (format('grant execute on function %s to %s', p_fn, v_role)) on conflict do nothing;
      execute format('revoke execute on function %s from %s', p_fn, v_role);
    end if;
  end loop;
end;
$$;
do $$
declare
  r record;
begin
  -- Signed-in people keep these. They got them only because everyone had them.
  grant execute on function public.committed_bags(text, date), public.ensure_bag_count(uuid, integer), public.derived_order_stage(uuid), public.bag_transition_block_reason(public.bag_custody, public.bag_custody, uuid), public.laundry_payment_config() to authenticated;
  perform private.lock_function(f::regprocedure, array['public', 'anon']) from unnest(array['public.committed_bags(text, date)', 'public.ensure_bag_count(uuid, integer)', 'public.derived_order_stage(uuid)', 'public.bag_transition_block_reason(public.bag_custody, public.bag_custody, uuid)', 'public.laundry_payment_config()']) f;
  -- The database calls these itself. Nobody else has a reason to.
  perform private.lock_function(f::regprocedure, array['public', 'anon', 'authenticated']) from unnest(array['public.create_laundry_custody(uuid)', 'public.create_retail_stops(uuid)', 'public.booking_blocked_for(uuid)']) f;
  perform private.lock_function(p.oid::regprocedure, array['public', 'anon', 'authenticated']) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype = 'trigger'::regtype and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  perform private.lock_function(p.oid::regprocedure, array['public', 'anon', 'authenticated']) from pg_proc p where p.pronamespace = 'private'::regnamespace and p.prorettype = 'trigger'::regtype;
  perform private.lock_function(p.oid::regprocedure, array['public', 'anon']) from pg_proc p where p.pronamespace = 'private'::regnamespace;
  -- Emptying a table skips every rule about whose rows they are.
  for r in select c.oid::regclass as t, a.privilege_type as p, g.rolname as g from pg_class c, aclexplode(c.relacl) a, pg_roles g
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and g.oid = a.grantee and g.rolname in ('anon', 'authenticated') and (a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER') or (g.rolname = 'anon' and c.relname <> 'waitlist' and a.privilege_type in ('INSERT', 'UPDATE', 'DELETE'))) loop
    insert into private.locks_undo (stmt) values (format('grant %s on table %s to %s', r.p, r.t, r.g)) on conflict do nothing;
    execute format('revoke %s on table %s from %s', r.p, r.t, r.g);
  end loop;
  for r in select c.oid::regclass as t from pg_class c where c.relnamespace = 'private'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity loop
    insert into private.locks_undo (stmt) values (format('alter table %s disable row level security', r.t)) on conflict do nothing;
    execute format('alter table %s enable row level security', r.t);
  end loop;
end;
$$;
drop function private.lock_function(regprocedure, text[]);
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg', 'image/png'] where id = 'custody-photos';
  end if;
end;
$$;

-- ── The money watch ────────────────────────────────────────
create table if not exists private.money_handled (key text primary key, note text not null check (length(btrim(note)) between 3 and 300), by_id uuid, at timestamptz not null default now(), ours integer, theirs integer);
alter table private.money_handled enable row level security;
revoke all on table private.money_handled from public, anon, authenticated;
comment on table private.money_handled is 'A mismatch someone looked at. If the numbers change, it comes back.';

/* Every payment we have at Stripe, and what we think happened to it. */
create or replace function private.our_payments()
returns table (intent_id text, what text, order_id uuid, shop_order_id uuid, state text, cents integer, ended boolean, since timestamptz, capture_before timestamptz, row_id uuid)
language sql stable security definer set search_path = public
as $$
  select c.stripe_payment_intent_id, 'pickup', j.order_id, null::uuid, c.status, case when c.status = 'captured' then c.captured_cents else c.amount_cents end, j.state in ('canceled', 'expired'), coalesce(j.hold_confirmed_at, c.created_at), c.capture_before, c.id
    from public.job_charges c join public.jobs j on j.id = c.job_id where c.stripe_payment_intent_id is not null
  union all
  select p.stripe_payment_intent_id, 'store', null, o.id, p.status, case when p.status = 'captured' then p.captured_cents else p.held_cents end, o.state in ('canceled', 'expired'), coalesce(o.placed_at, o.created_at), null, p.id
    from private.shop_payments p join public.shop_orders o on o.id = p.order_id where p.stripe_payment_intent_id is not null
  union all
  select p.stripe_payment_intent_id, 'laundry', p.order_id, null, case p.status when 'succeeded' then 'captured' when 'processing' then 'charging' else p.status end, p.amount_cents, false, p.created_at, null, p.id
    from public.payments p where p.stripe_payment_intent_id is not null and p.amount_cents > 0 and not exists (select 1 from public.job_charges c where c.stripe_payment_intent_id = p.stripe_payment_intent_id)
  union all
  select o.stripe_tip_payment_intent_id, 'tip', o.id, null, 'captured', o.tip_cents, false, coalesce(o.tip_charged_at, o.updated_at), null, o.id from public.orders o where o.tip_status = 'charged' and o.tip_cents > 0 and o.stripe_tip_payment_intent_id is not null;
$$;

/* What needs a person. "ours" is what we wrote down and "theirs" is what Stripe said. */
create or replace function private.money_problems()
returns table (key text, kind text, urgent boolean, intent_id text, order_id uuid, shop_order_id uuid, ours integer, theirs integer, due_at timestamptz, since timestamptz, refund_id uuid, detail text)
language sql stable security definer set search_path = public
as $$
  with p as (
    select o.*, f.status as says, f.received_cents, f.refunded_cents, f.checked_at,
      -- Stripe tells us the day for most cards. A card hold lasts seven days when it doesn't, so six is the last safe one.
      coalesce(f.capture_before, o.capture_before, o.since + interval '6 days') as until
    from private.our_payments() o left join private.stripe_facts f on f.intent_id = o.intent_id
  )
  select 'hold_ending:' || p.intent_id, 'hold_ending', p.until < now() + interval '6 hours', p.intent_id, p.order_id, p.shop_order_id, p.cents, null::integer, p.until, p.since, null::uuid, null::text
    from p where p.state = 'held' and not p.ended and p.says is distinct from 'canceled' and p.until < now() + interval '24 hours'
  union all select 'hold_gone:' || p.intent_id, 'hold_gone', true, p.intent_id, p.order_id, p.shop_order_id, p.cents, 0, null, p.since, null, null from p where p.state = 'held' and p.says = 'canceled'
  union all select 'hold_left:' || p.intent_id, 'hold_left', p.since < now() - interval '1 day', p.intent_id, p.order_id, p.shop_order_id, p.cents, null, p.until, p.since, null, null
    from p where p.since < now() - interval '30 minutes' and ((p.state = 'held' and p.ended and p.says is distinct from 'canceled') or (p.state in ('released', 'failed') and p.says = 'requires_capture'))
  union all select 'charge:' || p.intent_id, 'charge', true, p.intent_id, p.order_id, p.shop_order_id, p.cents, p.received_cents, null, p.since, null, null from p where p.state = 'captured' and p.says is not null and p.received_cents <> p.cents
  union all select 'charge_unknown:' || p.intent_id, 'charge_unknown', true, p.intent_id, p.order_id, p.shop_order_id, 0, p.received_cents, null, p.since, null, null
    from p where p.state in ('charging', 'failed', 'canceled', 'released') and p.says = 'succeeded' and p.received_cents > 0 and p.since < now() - interval '30 minutes'
  union all select 'receipt:' || o.id, 'receipt', true, y.stripe_payment_intent_id, null, o.id, y.captured_cents - o.delivery_cents, r.cents, null, coalesce(o.closed_at, o.placed_at), null, null
    from public.shop_orders o join private.shop_payments y on y.order_id = o.id join lateral (select sum(t.receipt_cents + coalesce(t.receipt_tax_cents, 0))::integer as cents, bool_and(t.receipt_cents is not null) as every from public.shop_order_stores t where t.order_id = o.id and t.state = 'confirmed') r on r.every
    where o.kind = 'same_day' and y.status = 'captured' and y.captured_cents - o.delivery_cents <> r.cents
  union all select 'refund:' || r.id, 'refund', r.status = 'failed', r.stripe_payment_intent_id, r.order_id, null, r.amount_cents, null, null, r.created_at, r.id, coalesce(r.failure, r.status)
    from private.order_refunds r where r.status = 'failed' or (r.status in ('new', 'pending') and r.updated_at < now() - interval '1 hour')
  union all select 'refund:' || r.id, 'refund', r.status = 'failed', y.stripe_payment_intent_id, null, r.order_id, r.cents, null, null, r.created_at, r.id, coalesce(r.failure, r.status)
    from private.shop_refunds r left join private.shop_payments y on y.order_id = r.order_id where r.status = 'failed' or (r.status in ('new', 'pending') and r.created_at < now() - interval '1 hour')
  -- Compared a while after we asked, so a refund on its way isn't a mismatch.
  union all select 'refunded:' || q.id, 'refunded', false, q.intent, q.order_id, q.shop_order_id, q.ours, q.theirs, null, q.at, null, null from (
    select o.id, min(p.intent_id) as intent, o.id as order_id, null::uuid as shop_order_id, o.amount_refunded as ours, sum(p.refunded_cents)::integer as theirs, min(p.checked_at) as at, o.updated_at as touched from public.orders o join p on p.order_id = o.id and p.what <> 'tip' and p.state = 'captured' group by o.id having bool_and(p.checked_at is not null)
    union all select o.id, min(p.intent_id), null, o.id, o.amount_refunded, sum(p.refunded_cents)::integer, min(p.checked_at), o.delivered_at from public.shop_orders o join p on p.shop_order_id = o.id and p.state = 'captured' group by o.id having bool_and(p.checked_at is not null)) q
    where q.ours <> q.theirs and not exists (select 1 from private.order_refunds r where r.order_id = q.order_id and (r.status in ('new', 'pending') or r.updated_at > q.at - interval '10 minutes'))
      and not exists (select 1 from private.shop_refunds r where r.order_id = q.shop_order_id and (r.status in ('new', 'pending') or r.created_at > q.at - interval '10 minutes'));
$$;

/* Which payments to ask Stripe about next. Open holds hourly, and each finished charge until we have its fee. */
create or replace function public.stripe_checks_due(p_limit integer default 40)
returns table (intent_id text) language plpgsql security definer set search_path = public
as $$
begin
  perform private.server_only();
  return query select q.intent_id from (
    select p.intent_id, min(case when p.state = 'held' or p.ended then 0 when p.state = 'charging' then 1 else 2 end) as rank, min(f.checked_at) as checked
    from private.our_payments() p left join private.stripe_facts f on f.intent_id = p.intent_id
    where f.intent_id is null or (p.state in ('held', 'charging') and f.checked_at < now() - interval '55 minutes')
      or (p.state in ('released', 'failed') and f.status in ('requires_capture', 'processing') and f.checked_at < now() - interval '55 minutes')
      or (p.state = 'captured' and p.since > now() - interval '120 days' and ((f.fee_cents is null and f.checked_at < now() - interval '55 minutes') or f.checked_at < now() - interval '3 days'
        or exists (select 1 from private.order_refunds r where r.stripe_payment_intent_id = p.intent_id and r.updated_at > f.checked_at) or exists (select 1 from private.shop_refunds r where r.order_id = p.shop_order_id and r.created_at > f.checked_at)))
    group by p.intent_id) q order by q.rank, q.checked nulls first, q.intent_id limit least(greatest(coalesce(p_limit, 40), 1), 100);
end;
$$;
create or replace function public.save_stripe_facts(p_rows jsonb)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  perform private.server_only();
  insert into private.stripe_facts as f (intent_id, status, amount_cents, received_cents, refunded_cents, fee_cents, live, capture_before, checked_at)
    select x.intent_id, x.status, x.amount_cents, coalesce(x.received_cents, 0), coalesce(x.refunded_cents, 0), x.fee_cents, x.live, x.capture_before, now()
    from jsonb_to_recordset(p_rows) x(intent_id text, status text, amount_cents integer, received_cents integer, refunded_cents integer, fee_cents integer, live boolean, capture_before timestamptz)
    -- Only payments that are ours.
    where exists (select 1 from private.our_payments() p where p.intent_id = x.intent_id)
    on conflict (intent_id) do update set status = excluded.status, amount_cents = excluded.amount_cents, received_cents = excluded.received_cents, refunded_cents = excluded.refunded_cents, fee_cents = coalesce(excluded.fee_cents, f.fee_cents), live = excluded.live, capture_before = coalesce(excluded.capture_before, f.capture_before), checked_at = now();
  get diagnostics v_n = row_count;
  -- Told once each, and only what can't wait.
  perform private.tell(a.id, case q.kind when 'hold_ending' then 'A card hold is about to end' when 'hold_gone' then 'A card hold ended before we charged it' when 'refund' then 'A refund didn''t go through' else 'Stripe and our records don''t match' end,
      'Open the war room, Money.', '/room', 'money-' || q.key || '-' || a.id)
    from private.money_problems() q cross join public.profiles a where q.urgent and a.is_admin and private.switch_on('money_watch', a.id) and not exists (select 1 from private.money_handled h where h.key = q.key and h.ours is not distinct from q.ours and h.theirs is not distinct from q.theirs);
  return v_n;
end;
$$;
/* A hold we may let go: the order is over, or we already let it go and Stripe still has it. Null when we may not. */
create or replace function public.hold_to_release(p_intent text)
returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  perform private.server_only();
  return (select jsonb_build_object('row_id', o.row_id, 'what', o.what, 'state', o.state) from private.our_payments() o where o.intent_id = p_intent and o.what in ('pickup', 'store') and exists (select 1 from private.money_problems() q where q.kind = 'hold_left' and q.intent_id = p_intent) limit 1);
end;
$$;

create or replace function public.money_watch()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if not private.switch_on('money_watch', auth.uid()) then return jsonb_build_object('on', false); end if;
  return jsonb_build_object('on', true, 'checked_at', (select max(f.checked_at) from private.stripe_facts f), 'live', (select bool_or(f.live) from private.stripe_facts f), 'holds', (select count(*) from private.our_payments() o where o.state = 'held'),
    'waiting', (select count(*) from private.our_payments() o where o.state <> 'new' and not exists (select 1 from private.stripe_facts f where f.intent_id = o.intent_id)),
    'problems', coalesce((select jsonb_agg(to_jsonb(q) || jsonb_build_object('name', p.full_name, 'phone', p.phone, 'code', private.shop_code(coalesce(q.order_id, q.shop_order_id)),
        'request_id', (select r.request_id from private.order_refunds r where r.id = q.refund_id), 'reason', (select r.reason from private.order_refunds r where r.id = q.refund_id), 'note', (select r.note from private.order_refunds r where r.id = q.refund_id)) order by q.urgent desc, q.due_at nulls last, q.since)
      from private.money_problems() q left join public.orders o on o.id = q.order_id left join public.shop_orders x on x.id = q.shop_order_id left join public.profiles p on p.id = coalesce(o.user_id, x.user_id)
      where not exists (select 1 from private.money_handled h where h.key = q.key and h.ours is not distinct from q.ours and h.theirs is not distinct from q.theirs)), '[]'));
end;
$$;
/* Someone looked, and says what they did. It stays away unless the numbers change. A hold about to end can't be put away. */
create or replace function public.handle_money(p_key text, p_note text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  q record;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_note, ''))) not between 3 and 300 then raise exception 'Say what you did.' using errcode = '22023', hint = 'said'; end if;
  select * into q from private.money_problems() x where x.key = p_key;
  if q.key is null then raise exception 'That one''s already fixed.' using errcode = 'P0001', hint = 'said'; end if;
  if q.kind in ('hold_ending', 'hold_left') then raise exception 'This one needs doing, not a note.' using errcode = 'P0001', hint = 'said'; end if;
  insert into private.money_handled (key, note, by_id, ours, theirs) values (p_key, btrim(p_note), auth.uid(), q.ours, q.theirs) on conflict (key) do update set note = excluded.note, by_id = excluded.by_id, at = now(), ours = excluded.ours, theirs = excluded.theirs;
end;
$$;

create or replace function public.stripe_watch_tick()
returns text language plpgsql security definer set search_path = public
as $$
declare
  v_url text; v_secret text; v_body jsonb;
begin
  if not coalesce((select (s.value ->> 'enabled')::boolean or jsonb_array_length(coalesce(s.value -> 'testers', '[]')) > 0 from public.app_settings s where s.key = 'money_watch'), false) then return 'off'; end if;
  if not exists (select 1 from public.stripe_checks_due(1)) then return 'nothing'; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'stripe_watch_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'stripe_watch_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    perform public.record_open_backend_error('stripe-watch', 'Payments are waiting to be checked with Stripe, but stripe_watch_url or stripe_watch_secret is not set');
    return 'not_configured';
  end if;
  v_body := jsonb_build_object('requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(url := v_url, body := v_body, timeout_milliseconds := 60000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')));
  return 'posted';
end;
$$;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'stripe-watch') then perform cron.unschedule('stripe-watch'); end if;
    perform cron.schedule('stripe-watch', '7-59/10 * * * *', 'select public.stripe_watch_tick()');
  end if;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.keep_stop_facts()', 'private.stop_is_fresh(public.stop_status, timestamptz, date)', 'private.keep_order_facts()', 'private.keep_bag_facts()', 'private.rated_by_owner()', 'private.our_payments()', 'private.money_problems()',
    'public.stripe_checks_due(integer)', 'public.save_stripe_facts(jsonb)', 'public.hold_to_release(text)', 'public.money_watch()', 'public.handle_money(text, text)', 'public.stripe_watch_tick()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;
grant execute on function public.money_watch(), public.handle_money(text, text) to authenticated;
grant execute on function public.stripe_checks_due(integer), public.save_stripe_facts(jsonb), public.hold_to_release(text) to service_role;
