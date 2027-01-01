-- When laundry isn't right: a free rewash or a full refund within 48 hours, and up to $100 for damage.
-- Also the notes WashHQ needs for a rewash, and scanning clean bags out.
--
--   laundry_care.enabled    customers can ask
--   laundry_care.outtake    WashHQ scans each clean bag out
--   laundry_care.bag_times  each bag's own times on Track
--
-- A rewash books itself: it's a real pickup on a real route day, with nothing to pay. Money is different.
-- A person decides that, and the refund goes through the same function and the same limits as every other one.

insert into public.app_settings (key, value) values
  ('laundry_care', '{"enabled": false, "outtake": false, "bag_times": false, "hours": 48, "damage_cents": 10000, "damage_days": 30}')
on conflict (key) do nothing;

create or replace function private.care(p_key text)
returns text language sql stable security definer set search_path = public
as $$ select value ->> p_key from public.app_settings where key = 'laundry_care' $$;

create or replace function public.laundry_care()
returns jsonb language sql stable security definer set search_path = public
as $$ select jsonb_build_object('enabled', coalesce(private.care('enabled')::boolean, false), 'outtake', coalesce(private.care('outtake')::boolean, false), 'bag_times', coalesce(private.care('bag_times')::boolean, false),
  'hours', private.care('hours')::integer, 'damage_cents', private.care('damage_cents')::integer, 'damage_days', private.care('damage_days')::integer) $$;

alter table public.orders add column if not exists rewash_of uuid references public.orders (id) on delete set null;
create unique index if not exists orders_one_rewash on public.orders (rewash_of) where rewash_of is not null;
comment on column public.orders.rewash_of is 'The order this washes again for free. Set only by book_rewash().';

/* Nobody makes their own pickup free. */
create or replace function private.keep_rewash_of()
returns trigger language plpgsql set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    new.rewash_of := case when tg_op = 'UPDATE' then old.rewash_of end;
  end if;
  return new;
end;
$$;
drop trigger if exists orders_keep_rewash_of on public.orders;
create trigger orders_keep_rewash_of before insert or update on public.orders for each row execute function private.keep_rewash_of();

alter table public.claims add column if not exists wants text check (wants in ('rewash', 'refund', 'damage'));
alter table public.claims add column if not exists item text check (length(item) between 2 and 80);
alter table public.claims add column if not exists asked_cents integer check (asked_cents > 0);
-- What an admin agreed to pay for damage. It can be less than they asked.
alter table public.claims add column if not exists decided_cents integer check (decided_cents > 0);
alter table public.claims add column if not exists by_hand_cents integer check (by_hand_cents > 0);
alter table public.claims add column if not exists by_hand_how text check (length(by_hand_how) between 2 and 80);
alter table public.claims add column if not exists answer text check (length(answer) between 2 and 300);
create unique index if not exists claims_one_ask on public.claims (order_id, wants) where wants in ('refund', 'rewash') and status <> 'resolved';
/* The app's own insert can't set any of these. Only the functions below do, and they run as the server. */
create or replace function private.care_through_server()
returns trigger language plpgsql set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') and num_nonnulls(new.wants, new.item, new.asked_cents, new.decided_cents, new.by_hand_cents, new.by_hand_how, new.answer) > 0 then
    raise exception 'Ask through the app' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists claims_care_through_server on public.claims;
create trigger claims_care_through_server before insert on public.claims for each row execute function private.care_through_server();

/* When it came home, from the driver's own stop. */
create or replace function private.home_at(p_order uuid)
returns timestamptz language sql stable security definer set search_path = public
as $$ select max(s.completed_at) from public.stops s join public.orders o on o.id = s.order_id where s.order_id = p_order and s.kind = 'laundry_return' and s.status = 'completed' and o.stage = 'delivered' $$;

/* Damage paid or on its way: to the card, and by hand. A refund that failed doesn't count. */
create or replace function private.damage_paid(p_order uuid)
returns integer language sql stable security definer set search_path = public
as $$ select (coalesce((select sum(f.amount_cents) from private.order_refunds f where f.order_id = p_order and f.reason = 'damage' and f.status <> 'failed'), 0)
  + coalesce((select sum(c.by_hand_cents) from public.claims c where c.order_id = p_order and c.wants = 'damage'), 0))::integer $$;

-- The $100 limit on a card refund now counts what was paid by hand.
do $$
declare
  v_def text := pg_get_functiondef('public.start_order_refund(uuid, integer, text, text, uuid, uuid)'::regprocedure);
  v_from constant text := 'coalesce((select sum(f.amount_cents) from private.order_refunds f where f.order_id = p_order and f.reason = ''damage'' and f.status <> ''failed''), 0) > 10000';
  v_to constant text := 'private.damage_paid(p_order) > 10000';
begin
  if position(v_to in v_def) = 0 then
    if position(v_from in v_def) = 0 then raise exception 'start_order_refund has changed. Look at it before running this.'; end if;
    execute replace(v_def, v_from, v_to);
  end if;
end;
$$;

/* What this customer can still ask for on this order, and what they already asked. */
create or replace function public.care_options(p_order uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  o public.orders;
  v_home timestamptz;
  v_until timestamptz;
  v_again public.orders;
  v_open boolean;
  v_left integer;
  v_refund public.claims;
begin
  select * into o from public.orders where id = p_order and user_id = auth.uid();
  if o.id is null then raise exception 'That order is gone' using errcode = 'P0002'; end if;
  if not coalesce(private.care('enabled')::boolean, false) then return null; end if;
  v_home := private.home_at(o.id);
  select * into v_again from public.orders r where r.rewash_of = o.id;
  -- Washed again and still not right: the clock starts over when that comes home.
  v_until := greatest(v_home, private.home_at(v_again.id)) + make_interval(hours => private.care('hours')::integer);
  v_open := v_home is not null and now() < v_until;
  select * into v_refund from public.claims c where c.order_id = o.id and c.wants = 'refund' order by c.created_at desc limit 1;
  v_left := (select coalesce(sum(greatest(x.cents, 0)), 0) from private.refundable(o.id) x);
  return jsonb_build_object('home_at', v_home, 'until', v_until, 'address_id', o.address_id, 'bags', o.bag_count, 'is_rewash', o.rewash_of is not null,
    'can_rewash', v_open and v_again.id is null and o.rewash_of is null and coalesce(v_refund.status, 'resolved') = 'resolved' and (v_refund.id is null or v_refund.answer is not null),
    'can_refund', v_open and v_left > 0 and v_refund.id is null and (v_again.id is null or v_again.stage = 'delivered'),
    'refund_cents', v_left,
    'rewash', case when v_again.id is not null then jsonb_build_object('order_id', v_again.id, 'stage', v_again.stage, 'scheduled_for', v_again.scheduled_for) end,
    'refund', case when v_refund.id is not null then jsonb_build_object('open', v_refund.status <> 'resolved', 'answer', v_refund.answer) end,
    'can_claim_damage', v_home is not null and v_home > now() - make_interval(days => private.care('damage_days')::integer) and private.damage_paid(o.id) < private.care('damage_cents')::integer
      and not exists (select 1 from public.claims c where c.order_id = o.id and c.wants = 'damage' and c.status <> 'resolved'),
    'damage_left_cents', greatest(0, private.care('damage_cents')::integer - private.damage_paid(o.id)),
    'damage', (select jsonb_agg(jsonb_build_object('item', c.item, 'asked_cents', c.asked_cents, 'open', c.status <> 'resolved', 'answer', c.answer,
        'paid_cents', coalesce(c.by_hand_cents, 0) + coalesce((select sum(f.amount_cents) from private.order_refunds f where f.request_id = c.id and f.status in ('pending', 'succeeded')), 0)) order by c.created_at desc)
      from public.claims c where c.order_id = o.id and c.wants = 'damage'));
end;
$$;

/* Theirs, home, and in time. Locks the order, so two taps are one answer. */
create or replace function private.care_order(p_order uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform 1 from public.orders where id = p_order and user_id = auth.uid() for update;
  v := public.care_options(p_order);
  if v is null then raise exception 'You can''t ask for this in the app yet. Call us and we''ll help.' using errcode = 'P0001'; end if;
  if v ->> 'home_at' is null then raise exception 'You can ask once your laundry is home.' using errcode = 'P0001'; end if;
  return v;
end;
$$;

/* A real pickup, on a day the route really runs, with nothing to pay. */
create or replace function public.book_rewash(p_order uuid, p_starts_at timestamptz, p_bags integer, p_note text, p_photo text default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb := private.care_order(p_order);
  o public.orders;
  v_id uuid;
  v_note text := btrim(coalesce(p_note, ''));
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
begin
  if v -> 'rewash' <> 'null' then return (v #>> '{rewash,order_id}')::uuid; end if;
  if not (v ->> 'can_rewash')::boolean then
    raise exception '%', case when now() >= (v ->> 'until')::timestamptz then 'A free rewash is for the first ' || private.care('hours') || ' hours. Call us and we''ll see what we can do.' else 'We''re already working on this order.' end using errcode = 'P0001';
  end if;
  if length(v_note) not between 2 and 500 then raise exception 'Tell us what to look for.' using errcode = 'P0001'; end if;
  select * into o from public.orders where id = p_order;
  if p_bags is null or p_bags not between 1 and o.bag_count then raise exception 'Send back up to % bags.', o.bag_count using errcode = 'P0001'; end if;
  if not exists (select 1 from public.available_pickup_days(o.address_id, 14) d where d.starts_at = p_starts_at) then
    raise exception 'That time isn''t open anymore. Pick another.' using errcode = 'P0001', hint = 'slot';
  end if;

  -- Booked as them, so every rule about days, areas, and unpaid orders is the same as any pickup.
  insert into public.orders (user_id, address_id, route_id, bag_count, scheduled_for, preferences)
  values (o.user_id, o.address_id, o.route_id, p_bags, p_starts_at, coalesce(o.preferences, '{}'::jsonb) || jsonb_build_object('rewash', left(v_note, 200)))
  returning id into v_id;
  insert into public.claims (order_id, user_id, issue, details, photo_path) values (o.id, o.user_id, 'redo', v_note, p_photo);
  -- Only the server can say there's nothing to pay.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true);
  update public.orders set rewash_of = o.id, paid = true, payment_status = 'paid', amount_cents = 0 where id = v_id;
  update public.claims set wants = 'rewash' where id = (select c.id from public.claims c where c.order_id = o.id and c.issue = 'redo' and c.wants is null order by c.created_at desc limit 1);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true);
  return v_id;
end;
$$;

/* All of it back, for someone to approve. */
create or replace function public.ask_refund(p_order uuid, p_note text, p_photo text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb := private.care_order(p_order);
  v_note text := btrim(coalesce(p_note, ''));
begin
  if v #>> '{refund,open}' = 'true' then return; end if;
  if not (v ->> 'can_refund')::boolean then
    raise exception '%', case when now() >= (v ->> 'until')::timestamptz then 'A full refund is for the first ' || private.care('hours') || ' hours. Call us and we''ll see what we can do.'
      when (v ->> 'refund_cents')::integer = 0 then 'There''s nothing left to refund on this order.' when v -> 'rewash' <> 'null' then 'Your rewash is on its way. If it still isn''t right, you can ask then.' else 'We already answered this. Call us if it still isn''t right.' end using errcode = 'P0001';
  end if;
  if length(v_note) not between 2 and 500 then raise exception 'Tell us what was wrong.' using errcode = 'P0001'; end if;
  insert into public.claims (order_id, user_id, issue, details, photo_path, wants, asked_cents) values (p_order, auth.uid(), 'redo', v_note, p_photo, 'refund', (v ->> 'refund_cents')::integer);
end;
$$;

/* One item, with a photo, and what it would cost to replace. */
create or replace function public.claim_damage(p_order uuid, p_item text, p_cents integer, p_note text, p_photo text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb := private.care_order(p_order);
begin
  if not (v ->> 'can_claim_damage')::boolean then
    raise exception '%', case when (v ->> 'damage_left_cents')::integer = 0 then 'Damage on this order is already paid in full.' when exists (select 1 from public.claims c where c.order_id = p_order and c.wants = 'damage' and c.status <> 'resolved') then 'We''re already looking at a claim on this order.'
      else 'It''s been over ' || private.care('damage_days') || ' days. Call us and we''ll see what we can do.' end using errcode = 'P0001';
  end if;
  if length(btrim(coalesce(p_item, ''))) not between 2 and 80 then raise exception 'Say what was damaged.' using errcode = 'P0001'; end if;
  if nullif(btrim(coalesce(p_photo, '')), '') is null or split_part(p_photo, '/', 1) <> auth.uid()::text then raise exception 'Add a photo of the damage.' using errcode = 'P0001'; end if;
  if p_cents is null or p_cents < 100 or p_cents > (v ->> 'damage_left_cents')::integer then
    raise exception 'We cover up to $% on this order.', trim(to_char((v ->> 'damage_left_cents')::integer / 100.0, 'FM990.00')) using errcode = 'P0001';
  end if;
  insert into public.claims (order_id, user_id, issue, details, photo_path, wants, item, asked_cents)
  values (p_order, auth.uid(), 'damage', nullif(left(btrim(coalesce(p_note, '')), 500), ''), p_photo, 'damage', btrim(p_item), p_cents);
end;
$$;

-- ── For an admin ──

/* One ask, with what the rules allow. Null for an ordinary report. */
create or replace function public.care_case(p_claim uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  c public.claims;
  o public.orders;
begin
  perform private.need_admin();
  select * into c from public.claims where id = p_claim;
  if c.wants is null then return null; end if;
  select * into o from public.orders where id = c.order_id;
  return jsonb_build_object('id', c.id, 'order_id', c.order_id, 'wants', c.wants, 'item', c.item, 'asked_cents', c.asked_cents, 'decided_cents', c.decided_cents, 'answer', c.answer, 'open', c.status <> 'resolved', 'by_hand_cents', c.by_hand_cents, 'by_hand_how', c.by_hand_how,
    'home_at', private.home_at(o.id), 'asked_at', c.created_at, 'bags', o.bag_count, 'paid_cents', o.amount_cents,
    'card_cents', (select coalesce(sum(greatest(x.cents, 0)), 0) from private.refundable(o.id) x),
    'damage_left_cents', greatest(0, private.care('damage_cents')::integer - private.damage_paid(o.id)),
    'rewash_for', (select r.scheduled_for from public.orders r where r.rewash_of = o.id),
    'refund', (select jsonb_build_object('cents', sum(f.amount_cents), 'failed', bool_or(f.status = 'failed'), 'unsure', bool_or(f.status = 'new'), 'failure', max(f.failure)) from private.order_refunds f where f.request_id = c.id having count(*) > 0));
end;
$$;

/* What we'll pay for the damage, before any of it is sent. It can change until some is. */
create or replace function public.decide_damage(p_claim uuid, p_cents integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  c public.claims;
begin
  perform private.need_admin();
  select * into c from public.claims where id = p_claim for update;
  if c.wants is distinct from 'damage' or c.status = 'resolved' then raise exception 'This one is already answered' using errcode = 'P0001'; end if;
  if c.decided_cents = p_cents then return; end if;
  if c.by_hand_cents is not null or exists (select 1 from private.order_refunds f where f.request_id = c.id and f.status <> 'failed') then raise exception 'Some of this is already paid' using errcode = 'P0001'; end if;
  perform 1 from public.orders where id = c.order_id for update;
  if p_cents is null or p_cents < 1 or p_cents > private.care('damage_cents')::integer - private.damage_paid(c.order_id) then
    raise exception 'Damage is covered up to $% an order', private.care('damage_cents')::integer / 100 using errcode = 'P0001';
  end if;
  update public.claims set decided_cents = p_cents, status = 'reviewing' where id = c.id;
end;
$$;

/* When it's more than they paid us by card, someone sends the rest and says so here. The amount is worked out, not typed. */
create or replace function public.pay_damage_by_hand(p_claim uuid, p_how text)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  c public.claims;
  v_rest integer;
begin
  perform private.need_admin();
  select * into c from public.claims where id = p_claim for update;
  if c.wants is distinct from 'damage' or c.decided_cents is null then raise exception 'Decide the amount first' using errcode = 'P0001'; end if;
  if c.by_hand_cents is not null then return c.by_hand_cents; end if;
  if length(btrim(coalesce(p_how, ''))) not between 2 and 80 then raise exception 'Say how you paid it' using errcode = 'P0001'; end if;
  v_rest := c.decided_cents - coalesce((select sum(f.amount_cents) from private.order_refunds f where f.request_id = c.id and f.status <> 'failed'), 0);
  if v_rest <= 0 then raise exception 'It''s all on their card already' using errcode = 'P0001'; end if;
  if exists (select 1 from private.refundable(c.order_id) x where x.cents > 0) then raise exception 'Send what you can to their card first' using errcode = 'P0001'; end if;
  update public.claims set by_hand_cents = v_rest, by_hand_how = btrim(p_how), status = 'resolved', resolved_at = now() where id = c.id;
  perform private.tell(c.user_id, 'We paid you $' || to_char(v_rest / 100.0, 'FM990.00'), 'For your ' || left(c.item, 40) || ', by ' || left(btrim(p_how), 30) || '. We''re sorry it happened.', '/report/' || c.order_id, 'damage-' || c.id);
  return v_rest;
end;
$$;

/* No, and why. They read the words. */
create or replace function public.decline_care(p_claim uuid, p_answer text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  c public.claims;
begin
  perform private.need_admin();
  select * into c from public.claims where id = p_claim for update;
  if c.wants is null or c.wants = 'rewash' or c.status = 'resolved' then raise exception 'This one is already answered' using errcode = 'P0001'; end if;
  if exists (select 1 from private.order_refunds f where f.request_id = c.id and f.status <> 'failed') then raise exception 'Money is already on its way back' using errcode = 'P0001'; end if;
  if length(btrim(coalesce(p_answer, ''))) not between 2 and 300 then raise exception 'Say why, in a few words' using errcode = 'P0001'; end if;
  update public.claims set answer = btrim(p_answer), status = 'resolved', resolved_at = now() where id = c.id;
  perform private.tell(c.user_id, 'We looked into your report', left(btrim(p_answer), 170), '/report/' || c.order_id, 'care-' || c.id);
end;
$$;

/* A refund sent for an ask uses the ask's own id, so it can't be sent twice. Once Stripe has it, the ask is done.
   Damage that's more than the card can take back stays open until the rest is paid by hand. */
create or replace function private.care_refunded()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  c public.claims;
begin
  if new.request_id is null or new.status = 'new' or new.status is not distinct from old.status then return new; end if;
  select * into c from public.claims where id = new.request_id for update;
  if c.wants is null then return new; end if;
  if new.status = 'failed' then
    update public.claims set status = 'reviewing', resolved_at = null where id = c.id;
  elsif not exists (select 1 from private.order_refunds f where f.request_id = c.id and f.status in ('new', 'failed'))
    and (c.wants <> 'damage' or (select sum(f.amount_cents) from private.order_refunds f where f.request_id = c.id) >= coalesce(c.decided_cents, 0)) then
    update public.claims set status = 'resolved', resolved_at = now() where id = c.id and status <> 'resolved';
  end if;
  return new;
end;
$$;
drop trigger if exists care_refunded on private.order_refunds;
create trigger care_refunded after update on private.order_refunds for each row execute function private.care_refunded();

-- ── For WashHQ ──

/* What to look for on the rewashes in the building or coming in. */
create or replace function public.rewash_notes()
returns table (order_id uuid, note text, photo_path text)
language sql stable security definer set search_path = public
as $$
  select o.id, coalesce(c.details, o.preferences ->> 'rewash'), c.photo_path
  from public.orders o left join lateral (select x.details, x.photo_path from public.claims x where x.order_id = o.rewash_of and x.wants = 'rewash' order by x.created_at desc limit 1) c on true
  where o.rewash_of is not null and o.stage <> 'delivered' and (public.is_washhq() or public.is_admin())
$$;

/* The count on a rewash. There's nothing to charge, so it never goes near Stripe. */
create or replace function public.count_rewash(p_order uuid, p_count integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.orders;
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
begin
  if not public.is_washhq() and not public.is_admin() then raise exception 'WashHQ only' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order for update;
  if o.rewash_of is null then raise exception 'This one isn''t a rewash' using errcode = 'P0001'; end if;
  if p_count is null or p_count not between 1 and 40 then raise exception 'Count 1 to 40 bags' using errcode = '22023'; end if;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true);
  update public.orders set bag_count = p_count, counted_at = coalesce(counted_at, now()) where id = o.id;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['private.care(text)', 'private.keep_rewash_of()', 'private.care_through_server()', 'private.home_at(uuid)', 'private.damage_paid(uuid)', 'private.care_order(uuid)', 'private.care_refunded()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['public.laundry_care()', 'public.care_options(uuid)', 'public.book_rewash(uuid, timestamptz, integer, text, text)', 'public.ask_refund(uuid, text, text)', 'public.claim_damage(uuid, text, integer, text, text)',
    'public.care_case(uuid)', 'public.decide_damage(uuid, integer)', 'public.pay_damage_by_hand(uuid, text)', 'public.decline_care(uuid, text)', 'public.rewash_notes()', 'public.count_rewash(uuid, integer)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
