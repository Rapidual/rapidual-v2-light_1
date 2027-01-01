-- 0126: The same pickup every week, booked for them, and neighbors who bring neighbors.
--
-- Autopilot books two days ahead, says so, and says it again the day before. Skipping or pausing is one tap, and stopping
-- is another. Nothing is charged until WashHQ counts the bags, like any pickup.
-- Neighbors: a credit is earned only when the neighbor's first laundry is home and paid for, and only if they're really
-- someone else: a different home, phone, and card. When we can't tell, it waits for us.
-- Off: app_settings 'autopilot', and 'referrals' from 0087, which also needs its two amounts.

insert into public.app_settings (key, value) values ('autopilot', '{"enabled": false, "testers": []}'::jsonb) on conflict (key) do nothing;

create table if not exists public.autopilots (
  user_id uuid primary key references auth.users (id) on delete cascade,
  address_id uuid references public.addresses (id) on delete set null,
  weekday integer not null check (weekday between 0 and 6),
  starts time not null,
  bags integer not null check (bags between 1 and 10),
  -- Stripe's reference for the card they chose. Stripe refuses one that isn't theirs.
  card text not null check (card ~ '^pm_[A-Za-z0-9_]{3,80}$'),
  active boolean not null default true,
  paused_until date,
  -- When they said yes, and to which words.
  agreed_at timestamptz not null default now(),
  agreed_to text not null,
  updated_at timestamptz not null default now()
);
/* One row for each week something happened to. A booked one whose order is gone was canceled, and isn't booked again. */
create table if not exists public.autopilot_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  state text not null check (state in ('booked', 'skipped', 'failed')),
  order_id uuid references public.orders (id) on delete set null,
  problem text check (length(problem) <= 300),
  at timestamptz not null default now(),
  primary key (user_id, day)
);
create index if not exists autopilot_days_order on public.autopilot_days (order_id);
alter table public.autopilots enable row level security;
alter table public.autopilot_days enable row level security;
revoke all on table public.autopilots, public.autopilot_days from public, anon, authenticated;
grant select on table public.autopilots, public.autopilot_days to authenticated;
grant all on table public.autopilots, public.autopilot_days to service_role;
drop policy if exists "own autopilot" on public.autopilots;
create policy "own autopilot" on public.autopilots for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "own autopilot days" on public.autopilot_days;
create policy "own autopilot days" on public.autopilot_days for select to authenticated using (user_id = auth.uid() or public.is_admin());

create or replace function private.require_autopilot()
returns uuid language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null or not private.switch_on('autopilot', auth.uid()) then raise exception 'This isn''t open yet.' using errcode = '42501', hint = 'said'; end if;
  return auth.uid();
end;
$$;
/* Their coming pickups on that day and time. Closed days and full routes are the same as any booking's. */
create or replace function private.autopilot_slots(p_user uuid)
returns table (day date, starts_at timestamptz, ends_at timestamptz, label text, route_id text)
language sql stable security definer set search_path = public
as $$
  select d.service_date, d.starts_at, d.ends_at, d.window_label, d.route_id
  from public.autopilots a cross join lateral public.available_pickup_days(a.address_id, 14) d
  where a.user_id = p_user and a.address_id is not null and extract(dow from d.service_date) = a.weekday and (d.starts_at at time zone 'America/Los_Angeles')::time = a.starts
    and (a.paused_until is null or d.service_date >= a.paused_until)
  order by d.starts_at;
$$;

create or replace function public.my_autopilot()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  a public.autopilots;
begin
  if auth.uid() is null or not private.switch_on('autopilot', auth.uid()) then return jsonb_build_object('on', false); end if;
  select * into a from public.autopilots where user_id = auth.uid();
  return jsonb_build_object('on', true,
    'plan', case when a.active and a.address_id is not null then jsonb_build_object('address_id', a.address_id, 'address', (select x.line1 from public.addresses x where x.id = a.address_id), 'weekday', a.weekday, 'time', (select e ->> 'label' from public.app_settings s, jsonb_array_elements(s.value -> 'windows') e where s.key = 'pickup_windows' and (e ->> 'start')::time = a.starts limit 1), 'bags', a.bags, 'card', a.card, 'paused_until', a.paused_until) end,
    'next', case when a.active then coalesce((select jsonb_agg(to_jsonb(q) order by q.day) from (
      select s.day, s.starts_at, s.label, case when d.state = 'booked' and d.order_id is null then 'skipped' else coalesce(d.state, 'planned') end as state, d.order_id, d.problem
      from private.autopilot_slots(auth.uid()) s left join public.autopilot_days d on d.user_id = auth.uid() and d.day = s.day
      -- One that can't be changed anymore isn't on the list.
      where not exists (select 1 from public.orders o where o.id = d.order_id and o.stage <> 'scheduled') order by s.day limit 4) q), '[]') else '[]'::jsonb end);
end;
$$;

/* Turn it on, or change it. The time has to be one they could book by hand. */
create or replace function public.save_autopilot(p_address uuid, p_starts_at timestamptz, p_bags integer, p_card text, p_agreed_to text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := private.require_autopilot();
  v_day date;
begin
  if not exists (select 1 from public.addresses x where x.id = p_address and x.user_id = v_user) then raise exception 'Pick one of your addresses.' using errcode = '22023', hint = 'said'; end if;
  select d.service_date into v_day from public.available_pickup_days(p_address, 14) d where d.starts_at = p_starts_at;
  if v_day is null then raise exception 'That time isn''t open anymore. Pick another.' using errcode = 'P0001', hint = 'said'; end if;
  -- A day we added once, like a holiday week's, isn't one we can promise every week.
  if (select count(distinct d.service_date) from public.available_pickup_days(p_address, 14) d where extract(dow from d.service_date) = extract(dow from v_day)) < 2 then
    raise exception 'We only pick up that day once. Pick a day we come every week.' using errcode = 'P0001', hint = 'said'; end if;
  if p_bags is null or p_bags not between 1 and 10 then raise exception 'Choose 1 to 10 bags.' using errcode = '22023', hint = 'said'; end if;
  if p_card is null or p_card !~ '^pm_[A-Za-z0-9_]{3,80}$' then raise exception 'Add a card first.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p_agreed_to, ''))) < 20 then raise exception 'Read the terms first' using errcode = '22023'; end if;
  insert into public.autopilots as a (user_id, address_id, weekday, starts, bags, card, agreed_to) values (v_user, p_address, extract(dow from v_day)::integer, (p_starts_at at time zone 'America/Los_Angeles')::time, p_bags, p_card, left(btrim(p_agreed_to), 1000))
  on conflict (user_id) do update set address_id = excluded.address_id, weekday = excluded.weekday, starts = excluded.starts, bags = excluded.bags, card = excluded.card, active = true, paused_until = null, agreed_at = now(), agreed_to = excluded.agreed_to, updated_at = now();
  -- A week that couldn't be booked gets another try with the new details. One they skipped stays skipped.
  delete from public.autopilot_days where user_id = v_user and state = 'failed';
  perform private.tell(v_user, 'Weekly pickups are on', 'Every ' || to_char(v_day, 'FMDay') || ', ' || p_bags || case when p_bags = 1 then ' bag' else ' bags' end || '. We tell you before each one, and you can skip, pause, or stop any time.', '/recurring', 'autopilot-on-' || v_user || '-' || extract(epoch from now())::bigint);
end;
$$;
/* Weeks off. Null starts it again. A pickup already booked in those weeks comes off too. */
create or replace function public.pause_autopilot(p_weeks integer)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := private.require_autopilot();
  v_until date := private.oc_now()::date + 7 * p_weeks;
begin
  if p_weeks is not null and p_weeks not between 1 and 12 then raise exception 'Pause for up to 12 weeks.' using errcode = '22023', hint = 'said'; end if;
  update public.autopilots set paused_until = v_until, updated_at = now() where user_id = v_user;
  if v_until is not null then
    delete from public.orders o using public.autopilot_days d where d.user_id = v_user and d.order_id = o.id and o.user_id = v_user and o.stage = 'scheduled' and d.day < v_until;
  end if;
end;
$$;
/* Stops it. A pickup already booked stays unless they skip it. */
create or replace function public.stop_autopilot()
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := private.require_autopilot();
begin
  update public.autopilots set active = false, paused_until = null, updated_at = now() where user_id = v_user;
end;
$$;
/* Skip one week, or take the skip back. */
create or replace function public.skip_autopilot(p_day date, p_skip boolean)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := private.require_autopilot();
  v_order uuid;
begin
  if not exists (select 1 from private.autopilot_slots(v_user) s where s.day = p_day) then raise exception 'That pickup isn''t on your plan.' using errcode = 'P0001', hint = 'said'; end if;
  perform pg_advisory_xact_lock(hashtextextended('autopilot:' || v_user, 0));
  if not p_skip then delete from public.autopilot_days where user_id = v_user and day = p_day and (state <> 'booked' or order_id is null); return; end if;
  select d.order_id into v_order from public.autopilot_days d where d.user_id = v_user and d.day = p_day;
  if v_order is not null then
    delete from public.orders o where o.id = v_order and o.user_id = v_user and o.stage = 'scheduled';
    if not found then raise exception 'Your driver already has it. Call us and we''ll help.' using errcode = 'P0001', hint = 'said'; end if;
  end if;
  insert into public.autopilot_days (user_id, day, state) values (v_user, p_day, 'skipped') on conflict (user_id, day) do update set state = 'skipped', order_id = null, problem = null, at = now();
end;
$$;

/* Every ten minutes, 9 AM to 8 PM. Books what's two days away, and says "tomorrow" the afternoon before. */
create or replace function public.autopilot_tick(p_now timestamptz default now())
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_oc timestamp := p_now at time zone 'America/Los_Angeles';
  a record; s record;
  v_order uuid; v_said text; v_when text; v_bags text; v_offer jsonb;
  v_n integer := 0;
begin
  if v_oc::time not between time '09:00' and time '20:00' then return 0; end if;
  for a in select p.* from public.autopilots p where p.active and p.address_id is not null and private.switch_on('autopilot', p.user_id) and not exists (select 1 from public.profiles x where x.id = p.user_id and x.deletion_pending_at is not null) loop
    v_bags := a.bags || case when a.bags = 1 then ' bag' else ' bags' end;
    for s in select t.*, d.state, d.order_id from private.autopilot_slots(a.user_id) t left join public.autopilot_days d on d.user_id = a.user_id and d.day = t.day where t.day <= v_oc::date + 2 loop
      v_when := to_char(s.day, 'FMDay') || ', ' || s.label;
      if s.state is null then
        perform pg_advisory_xact_lock(hashtextextended('autopilot:' || a.user_id, 0));
        begin
          -- One they booked by hand that day is this week's.
          select o.id into v_order from public.orders o where o.user_id = a.user_id and o.stage = 'scheduled' and (o.scheduled_for at time zone 'America/Los_Angeles')::date = s.day order by o.created_at limit 1;
          if v_order is null then
            insert into public.orders (user_id, address_id, route_id, bag_count, estimated_bag_count, scheduled_for, preferences, payment_status, stripe_payment_method_id, promo_code)
            values (a.user_id, a.address_id, s.route_id, a.bags, a.bags, s.starts_at, '{}', 'method_saved', a.card,
              -- A credit they've earned goes on the next pickup. They'd have to remember it otherwise.
              (select c.code from public.customer_credits c where c.user_id = a.user_id and not exists (select 1 from public.orders x where x.user_id = c.user_id and x.promo_code = c.code) order by c.created_at, c.code limit 1)) returning id into v_order;
          end if;
          insert into public.autopilot_days (user_id, day, state, order_id) values (a.user_id, s.day, 'booked', v_order);
          perform private.tell(a.user_id, 'Pickup ' || v_when, 'Leave ' || v_bags || ' out.' || coalesce((select ' Your $' || to_char(c.cents / 100.0, 'FM990.00') || ' credit is on it.' from public.orders x join public.customer_credits c on c.code = x.promo_code where x.id = v_order), '') || ' Not this week? Skip it in one tap.', '/recurring', 'autopilot-' || a.user_id || '-' || s.day);
          v_n := v_n + 1;
        exception when others then
          -- Only our own words go to a customer.
          v_said := case when public.booking_blocked_for(a.user_id) then 'Your last laundry still needs to be paid for.' else 'Something went wrong on our side. Book it yourself, or call us.' end;
          raise warning 'autopilot % %: % %', a.user_id, s.day, sqlstate, sqlerrm;
          insert into public.autopilot_days (user_id, day, state, problem) values (a.user_id, s.day, 'failed', v_said) on conflict do nothing;
          perform private.tell(a.user_id, 'We couldn''t book ' || to_char(s.day, 'FMDay') || '''s pickup', v_said, '/recurring', 'autopilot-no-' || a.user_id || '-' || s.day);
        end;
      elsif s.state = 'booked' and s.order_id is not null and s.day = v_oc::date + 1 and v_oc::time >= time '16:00' then
        v_offer := private.add_on_for(a.user_id);
        if v_offer ->> 'order_id' = s.order_id::text and exists (select 1 from public.offer_choices c where c.user_id = a.user_id and c.push) then
          perform private.tell(a.user_id, 'Your driver comes tomorrow, ' || s.label, 'Leave ' || v_bags || ' out. Add something from a store for $' || to_char((v_offer ->> 'fee_cents')::numeric / 100, 'FM990.00') || ' on the same trip.', '/(tabs)/marketplace', 'autopilot-eve-' || a.user_id || '-' || s.day);
        else
          perform private.tell(a.user_id, 'Your driver comes tomorrow, ' || s.label, 'Leave ' || v_bags || ' out.', '/recurring', 'autopilot-eve-' || a.user_id || '-' || s.day);
        end if;
      end if;
    end loop;
  end loop;
  return v_n;
end;
$$;
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then raise notice 'pg_cron is not installed. Weekly pickups will not book themselves.'; return; end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'autopilot';
  perform cron.schedule('autopilot', '3-59/10 * * * *', 'select public.autopilot_tick()');
end;
$$;

-- ── Neighbors ──────────────────────────────────────────────
/* Stripe's fingerprint of a card. The same card has the same one on every account. It isn't a card number and can't become one. */
create table if not exists private.card_prints (user_id uuid not null references auth.users (id) on delete cascade, print text not null check (length(print) between 6 and 64), at timestamptz not null default now(), primary key (user_id, print));
create index if not exists card_prints_print on private.card_prints (print);
/* What became of each neighbor's first order. */
create table if not exists private.referral_results (
  friend_id uuid primary key references auth.users (id) on delete cascade,
  referrer_id uuid references auth.users (id) on delete set null,
  order_id uuid references public.orders (id) on delete set null,
  outcome text not null check (outcome in ('paid', 'waiting', 'refused')),
  reason text check (reason in ('same_home', 'same_phone', 'same_card', 'no_card_check', 'limit', 'ops')),
  at timestamptz not null default now(), decided_by uuid, decided_at timestamptz
);
alter table private.card_prints enable row level security;
alter table private.referral_results enable row level security;
revoke all on table private.card_prints, private.referral_results from public, anon, authenticated;
create or replace function public.note_card_print(p_user uuid, p_print text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the server notes a card' using errcode = '42501'; end if;
  insert into private.card_prints (user_id, print) values (p_user, p_print) on conflict do nothing;
end;
$$;

create or replace function private.earn_referral()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  r public.referrals;
  v_max integer := coalesce((select (value ->> 'max_friends')::integer from public.app_settings where key = 'referrals'), 20);
  v_reason text;
  v_outcome text;
begin
  select * into r from public.referrals where user_id = new.user_id;
  if r.referred_by is null or r.thanks_cents is null or coalesce(new.amount_cents, 0) <= 0 then return new; end if;
  -- One at a time for each person, so two friends finishing together can't pass the limit.
  perform pg_advisory_xact_lock(hashtextextended('referral:' || r.referred_by, 0));
  if exists (select 1 from private.referral_results x where x.friend_id = new.user_id) then return new; end if;
  v_reason := case
    when exists (select 1 from public.addresses a join public.addresses b on lower(btrim(a.line1)) = lower(btrim(b.line1)) and coalesce(lower(btrim(a.line2)), '') = coalesce(lower(btrim(b.line2)), '') and a.zip = b.zip where a.id = new.address_id and b.user_id = r.referred_by) then 'same_home'
    when exists (select 1 from public.profiles a join public.profiles b on right(regexp_replace(a.phone, '\D', '', 'g'), 10) = right(regexp_replace(b.phone, '\D', '', 'g'), 10) where a.id = new.user_id and b.id = r.referred_by and length(regexp_replace(a.phone, '\D', '', 'g')) >= 10) then 'same_phone'
    when exists (select 1 from private.card_prints a join private.card_prints b on b.print = a.print and b.user_id <> a.user_id where a.user_id = new.user_id) then 'same_card'
    when (select count(*) from public.customer_credits where user_id = r.referred_by and reason = 'thanks') >= v_max then 'limit'
    -- We never saw their card's fingerprint, or the neighbor's. Not a no. A person looks.
    when not exists (select 1 from private.card_prints a where a.user_id = new.user_id) then 'no_card_check' end;
  v_outcome := case v_reason when 'no_card_check' then 'waiting' else case when v_reason is null then 'paid' else 'refused' end end;
  insert into private.referral_results (friend_id, referrer_id, order_id, outcome, reason) values (new.user_id, r.referred_by, new.id, v_outcome, v_reason);
  if v_outcome = 'paid' then perform private.thank_neighbor(new.user_id, r.referred_by, r.thanks_cents); end if;
  return new;
exception when others then
  -- A thank-you never stops a delivery.
  raise warning 'referral credit failed for order %: %', new.id, sqlerrm;
  return new;
end;
$$;
create or replace function private.thank_neighbor(p_friend uuid, p_referrer uuid, p_cents integer)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if private.give_credit(p_referrer, p_cents, 'thanks', p_friend) then
    perform private.tell(p_referrer, 'You earned $' || to_char(p_cents / 100.0, 'FM990.00'), 'A neighbor''s first laundry is done. It''s ready for your next pickup.', '/refer', 'referral-' || p_friend);
  end if;
end;
$$;
/* Their own page to send, once app_settings referrals has a "link", like https://rapidual.com/r/. Null means the code is enough. */
create or replace function public.neighbor_link()
returns text language sql stable security definer set search_path = public
as $$ select (s.value ->> 'link') || r.code from public.app_settings s join public.referrals r on r.user_id = auth.uid() where s.key = 'referrals' and s.value ->> 'link' ~ '^https://[a-z0-9.-]+/[a-z/]*$' $$;

/* What neighbors cost, and what they bring: who joined, whether they ordered, how close they are, and stops on each street's day. */
create or replace function public.neighbor_board()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_today date := private.oc_now()::date;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return (with j as (
    select f.user_id as friend, f.referred_by as referrer, f.created_at, x.outcome, x.reason, x.at,
      (select a.zip from public.orders o join public.addresses a on a.id = o.address_id where o.user_id = f.user_id order by o.created_at limit 1) as zip,
      private.flat_miles(fa.lat, fa.lng, ra.lat, ra.lng) as apart,
      coalesce((select sum(c.cents) from public.customer_credits c where c.friend_id = f.user_id), 0) as given,
      coalesce((select sum(c.cents) from public.customer_credits c where c.friend_id = f.user_id and exists (select 1 from public.orders o where o.user_id = c.user_id and o.promo_code = c.code and o.stage = 'delivered')), 0) as used,
      (select count(*) from public.orders o where o.user_id = f.user_id and o.stage = 'delivered') as orders
    from public.referrals f
    left join lateral (select a.lat, a.lng from public.orders o join public.addresses a on a.id = o.address_id where o.user_id = f.user_id order by o.created_at limit 1) fa on true
    left join lateral (select a.lat, a.lng from public.addresses a left join public.orders o on o.address_id = a.id where a.user_id = f.referred_by order by o.created_at desc nulls last limit 1) ra on true
    left join private.referral_results x on x.friend_id = f.user_id
    where f.referred_by is not null
  ), days as (
    -- Laundry stops at one ZIP on one day. More of them means less driving for each.
    select a.zip, s.service_date as d, count(*) as n from public.stops s join public.orders o on o.id = s.order_id join public.addresses a on a.id = o.address_id
    where s.status = 'completed' and s.service_date between v_today - 56 and v_today group by 1, 2
  ), z as (
    select j.zip, count(*) as joined, count(*) filter (where j.orders > 0) as ordered, sum(j.given) as given, sum(j.used) as used from j where j.zip is not null group by 1
  )
  select jsonb_build_object(
    'terms', (select to_jsonb(t) from private.referral_terms() t),
    'joined', (select count(*) from j), 'ordered', (select count(*) from j where orders > 0), 'given_cents', (select coalesce(sum(given), 0) from j), 'used_cents', (select coalesce(sum(used), 0) from j),
    'close', (select count(*) from j where apart <= 0.5 and orders > 0),
    'zips', coalesce((select jsonb_agg(jsonb_build_object('zip', z.zip, 'joined', z.joined, 'ordered', z.ordered, 'given_cents', z.given, 'used_cents', z.used,
      'stops_now', (select round(avg(d.n), 1) from days d where d.zip = z.zip and d.d > v_today - 28), 'stops_before', (select round(avg(d.n), 1) from days d where d.zip = z.zip and d.d <= v_today - 28)) order by z.ordered desc, z.zip) from z), '[]'),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('friend_id', j.friend, 'friend', p.full_name, 'referrer', q.full_name, 'zip', j.zip, 'miles', round(j.apart::numeric, 1), 'at', j.at) order by j.at) from j join public.profiles p on p.id = j.friend left join public.profiles q on q.id = j.referrer where j.outcome = 'waiting'), '[]'),
    'refused', coalesce((select jsonb_agg(jsonb_build_object('friend_id', j.friend, 'friend', p.full_name, 'referrer', q.full_name, 'reason', j.reason, 'at', j.at) order by j.at desc) from j join public.profiles p on p.id = j.friend left join public.profiles q on q.id = j.referrer where j.outcome = 'refused'), '[]')));
end;
$$;
create or replace function public.decide_neighbor(p_friend uuid, p_give boolean)
returns void language plpgsql security definer set search_path = public
as $$
declare
  x private.referral_results;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  update private.referral_results set outcome = case when p_give then 'paid' else 'refused' end, reason = 'ops', decided_by = auth.uid(), decided_at = now() where friend_id = p_friend and outcome = 'waiting' returning * into x;
  if x.friend_id is null then raise exception 'Someone already decided this one.' using errcode = 'P0001', hint = 'said'; end if;
  if p_give and x.referrer_id is not null then perform private.thank_neighbor(p_friend, x.referrer_id, (select r.thanks_cents from public.referrals r where r.user_id = p_friend)); end if;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.require_autopilot()', 'private.autopilot_slots(uuid)', 'public.my_autopilot()', 'public.save_autopilot(uuid, timestamptz, integer, text, text)', 'public.pause_autopilot(integer)', 'public.stop_autopilot()', 'public.skip_autopilot(date, boolean)', 'public.autopilot_tick(timestamptz)',
    'public.note_card_print(uuid, text)', 'private.thank_neighbor(uuid, uuid, integer)', 'private.earn_referral()', 'public.neighbor_link()', 'public.neighbor_board()', 'public.decide_neighbor(uuid, boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['my_autopilot()', 'save_autopilot(uuid, timestamptz, integer, text, text)', 'pause_autopilot(integer)', 'stop_autopilot()', 'skip_autopilot(date, boolean)', 'neighbor_link()', 'neighbor_board()', 'decide_neighbor(uuid, boolean)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  grant execute on function public.note_card_print(uuid, text), public.autopilot_tick(timestamptz) to service_role;
end;
$$;
