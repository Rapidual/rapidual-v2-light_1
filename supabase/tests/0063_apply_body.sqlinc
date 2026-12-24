-- What drivers have earned, and paying it out through Stripe Connect Express.
--
-- * private.driver_ledger has one row for each thing earned: a finished "Pick up
--   now" trip, a tip the customer's card paid, or a cancel fee. Each ties to its
--   offer, order, or job, so none can be counted twice.
-- * A payout covers whole rows. Every row is in one payout or none, so what a
--   driver is owed is always the rows that aren't in one.
-- * Every day a job pays whatever was earned before this week's Monday. On most
--   days that's nothing. A driver who finishes setup on a Wednesday isn't left
--   waiting a week.
-- * Pay for scheduled routes isn't here. How much, and by the hour or the stop, is
--   the founder's to decide.
--
-- Off until app_settings driver_payouts says test or live. The app can't change it.
-- Driver ids here have no foreign key on purpose. If a driver deletes their
-- account, they're still owed the money, and Stripe still knows where it goes.

insert into public.app_settings (key, value) values ('driver_payouts', '{"mode": "off"}') on conflict (key) do nothing;

create or replace function private.payouts_mode()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when s.value ->> 'mode' in ('test', 'live') then s.value ->> 'mode' else 'off' end
  from (select (select value from public.app_settings where key = 'driver_payouts') as value) s;
$$;

create table if not exists private.driver_payout_accounts (
  driver_id uuid not null,
  live boolean not null,
  stripe_account_id text not null unique,
  -- Stripe says money can be sent to it.
  ready boolean not null default false,
  -- Stripe is waiting for something from the driver.
  needs_info boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (driver_id, live)
);

create table if not exists private.driver_payouts (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null,
  live boolean not null,
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'new' check (status in ('new', 'sent', 'failed')),
  attempt integer not null default 1,
  stripe_transfer_id text unique,
  failure text check (length(failure) <= 200),
  leased_until timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  check ((status = 'sent') = (sent_at is not null))
);
create index if not exists driver_payouts_driver on private.driver_payouts (driver_id, created_at desc);
create index if not exists driver_payouts_open on private.driver_payouts (created_at) where status <> 'sent';

create table if not exists private.driver_ledger (
  id bigint generated always as identity primary key,
  driver_id uuid not null,
  kind text not null check (kind in ('trip', 'tip', 'cancel_fee')),
  amount_cents integer not null check (amount_cents > 0),
  -- 'trip:<offer>', 'tip:<order>', or 'cancel:<job>'.
  source text not null unique,
  earned_at timestamptz not null,
  payout_id uuid references private.driver_payouts (id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists driver_ledger_owed on private.driver_ledger (driver_id, earned_at) where payout_id is null;
create index if not exists driver_ledger_driver on private.driver_ledger (driver_id, earned_at desc);
create index if not exists driver_ledger_payout on private.driver_ledger (payout_id);

alter table private.driver_payout_accounts enable row level security;
alter table private.driver_payouts enable row level security;
alter table private.driver_ledger enable row level security;
revoke all on table private.driver_payout_accounts, private.driver_payouts, private.driver_ledger from public, anon, authenticated;

-- An amount never changes after it's written, and a row in a payout stays there.
create or replace function private.keep_ledger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Earnings can''t be deleted' using errcode = '42501';
  end if;
  if (new.driver_id, new.kind, new.amount_cents, new.source, new.earned_at) is distinct from (old.driver_id, old.kind, old.amount_cents, old.source, old.earned_at)
     or (old.payout_id is not null and new.payout_id is distinct from old.payout_id) then
    raise exception 'Earnings can''t be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists driver_ledger_keep on private.driver_ledger;
create trigger driver_ledger_keep before update or delete on private.driver_ledger
  for each row execute function private.keep_ledger();

/*
 * Writes anything earned that isn't in the ledger yet. It reads what the scans,
 * stops, and charges already say, so it can run at any time, and running it twice
 * changes nothing. Null does every driver.
 */
create or replace function private.post_earnings(p_driver uuid default null)
returns void
language sql
security definer
set search_path = public
as $$
  -- A trip pays when its stop is finished, by the driver who took the offer.
  insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at)
  select f.driver_id, 'trip', f.pay_cents, 'trip:' || f.id, s.completed_at
  from public.job_offers f
  join public.jobs j on j.id = f.job_id
  join public.stops s on s.order_id = j.order_id and s.assigned_driver_id = f.driver_id
    and s.kind = (case f.leg when 'pickup' then 'laundry_pickup' else 'laundry_return' end)::public.stop_kind
  where f.state = 'accepted' and f.pay_cents > 0 and s.status = 'completed' and s.completed_at is not null
    and (p_driver is null or f.driver_id = p_driver)
  on conflict (source) do nothing;

  -- All of a tip goes to the driver who brings the laundry back, once the card has paid it.
  insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at)
  select s.assigned_driver_id, 'tip', o.tip_cents, 'tip:' || o.id, coalesce(o.tip_charged_at, s.completed_at)
  from public.orders o
  join public.stops s on s.order_id = o.id and s.kind = 'laundry_return'
  where o.tip_status = 'charged' and o.tip_cents > 0 and s.assigned_driver_id is not null and s.status = 'completed'
    and coalesce(o.tip_charged_at, s.completed_at) is not null
    and (p_driver is null or s.assigned_driver_id = p_driver)
  on conflict (source) do nothing;

  -- A cancel fee is the driver's, and only what the card really paid.
  insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at)
  select j.driver_id, 'cancel_fee', least(j.cancel_fee_cents, sum(c.captured_cents))::integer, 'cancel:' || j.id, coalesce(j.ended_at, j.updated_at)
  from public.jobs j join public.job_charges c on c.job_id = j.id and c.status = 'captured'
  where j.state = 'canceled' and j.cancel_fee_cents > 0 and j.driver_id is not null
    and (p_driver is null or j.driver_id = p_driver)
  group by j.id
  having sum(c.captured_cents) > 0
  on conflict (source) do nothing;
$$;

-- A driver who deletes their account: write down what they earned while we still know it was them.
create or replace function private.post_before_leaving()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.post_earnings(old.id);
  return old;
end;
$$;
drop trigger if exists profiles_post_earnings on public.profiles;
create trigger profiles_post_earnings before delete on public.profiles
  for each row when (old.is_driver) execute function private.post_before_leaving();

/* Midnight on this week's Monday, in California. */
create or replace function private.pay_week_start(p_at timestamptz default now())
returns timestamptz
language sql
stable
set search_path = public
as $$ select date_trunc('week', p_at at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' $$;

/* Everything the driver's pay screen shows. */
create or replace function public.my_pay()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text := private.payouts_mode();
  v_me uuid := auth.uid();
begin
  if v_me is null or not exists (select 1 from public.profiles p where p.id = v_me and p.is_driver) then
    raise exception 'Only drivers have pay' using errcode = '42501';
  end if;
  perform private.post_earnings(v_me);
  return jsonb_build_object(
    'mode', v_mode,
    'owed_cents', (select coalesce(sum(l.amount_cents), 0) from private.driver_ledger l where l.driver_id = v_me and l.payout_id is null),
    -- Paid at the next run. The rest was earned this week, and goes out after Monday.
    'due_cents', (select coalesce(sum(l.amount_cents), 0) from private.driver_ledger l where l.driver_id = v_me and l.payout_id is null and l.earned_at < private.pay_week_start()),
    'sending_cents', (select coalesce(sum(p.amount_cents), 0) from private.driver_payouts p where p.driver_id = v_me and p.status <> 'sent'),
    'next_payday', (private.pay_week_start() at time zone 'America/Los_Angeles')::date + 7,
    'account', (select jsonb_build_object('ready', a.ready, 'needs_info', a.needs_info) from private.driver_payout_accounts a where a.driver_id = v_me and a.live = (v_mode = 'live')),
    'payouts', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]') from (
      select p.id, p.amount_cents as cents, p.status, coalesce(p.sent_at, p.created_at) as at,
        (select count(*) from private.driver_ledger l where l.payout_id = p.id) as items
      from private.driver_payouts p where p.driver_id = v_me order by p.created_at desc limit 26) x),
    'entries', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc, x.id desc), '[]') from (
      select l.id, l.kind, l.amount_cents as cents, l.earned_at as at, l.payout_id is not null as paid
      from private.driver_ledger l where l.driver_id = v_me order by l.earned_at desc, l.id desc limit 60) x)
  );
end;
$$;

/* Trips and cancel fees by day. Tips have their own report already. */
create or replace function public.my_trip_pay(p_from date, p_to date)
returns table (day date, cents bigint, trips bigint)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.post_earnings(auth.uid()) where auth.uid() is not null;
  return query
    select (l.earned_at at time zone 'America/Los_Angeles')::date, sum(l.amount_cents)::bigint, count(*) filter (where l.kind = 'trip')
    from private.driver_ledger l
    where l.driver_id = auth.uid() and l.kind <> 'tip' and (l.earned_at at time zone 'America/Los_Angeles')::date between p_from and p_to
    group by 1 order by 1 desc;
end;
$$;

-- ── For the server ─────────────────────────────────────────

create or replace function public.payout_account(p_driver uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('mode', private.payouts_mode(),
    'account', (select a.stripe_account_id from private.driver_payout_accounts a where a.driver_id = p_driver and a.live = (private.payouts_mode() = 'live')));
$$;

/* The first account for a driver wins, so two taps can't leave two. */
create or replace function public.save_payout_account(p_driver uuid, p_live boolean, p_account text, p_ready boolean, p_needs_info boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account text;
begin
  -- Two taps at once can bring the same account. One at a time for each driver.
  perform pg_advisory_xact_lock(hashtextextended('payout_account:' || p_driver::text, 0));
  insert into private.driver_payout_accounts (driver_id, live, stripe_account_id, ready, needs_info)
  values (p_driver, p_live, p_account, p_ready, p_needs_info)
  on conflict (driver_id, live) do update set ready = excluded.ready, needs_info = excluded.needs_info, updated_at = now()
    where private.driver_payout_accounts.stripe_account_id = excluded.stripe_account_id;
  select a.stripe_account_id into v_account from private.driver_payout_accounts a where a.driver_id = p_driver and a.live = p_live;
  return v_account;
end;
$$;

/* Drivers with something to be paid, and an account to ask Stripe about first. */
create or replace function public.payout_accounts_due()
returns table (driver_id uuid, account text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if private.payouts_mode() = 'off' then return; end if;
  perform private.post_earnings();
  return query
    select a.driver_id, a.stripe_account_id from private.driver_payout_accounts a
    where a.live = (private.payouts_mode() = 'live')
      and (exists (select 1 from private.driver_ledger l where l.driver_id = a.driver_id and l.payout_id is null and l.earned_at < private.pay_week_start())
        or exists (select 1 from private.driver_payouts p where p.driver_id = a.driver_id and p.live = a.live and p.status <> 'sent'));
end;
$$;

/*
 * Makes the payouts that are due and hands out the ones Stripe still has to be
 * asked for. One that failed gets a new attempt. One that's mid-flight is left
 * alone for ten minutes, then asked for again with the same key.
 */
create or replace function public.claim_driver_payouts(p_live boolean)
returns table (payout_id uuid, account text, cents integer, attempt integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  r record;
  v_id uuid;
begin
  -- The key in the function and the switch in the database have to agree.
  if private.payouts_mode() <> (case when p_live then 'live' else 'test' end) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('driver_payouts', 0));
  perform private.post_earnings();
  for r in
    select l.driver_id, sum(l.amount_cents)::integer as cents
    from private.driver_ledger l
    join private.driver_payout_accounts a on a.driver_id = l.driver_id and a.live = p_live and a.ready
    where l.payout_id is null and l.earned_at < private.pay_week_start()
    group by l.driver_id
  loop
    insert into private.driver_payouts (driver_id, live, amount_cents) values (r.driver_id, p_live, r.cents) returning id into v_id;
    update private.driver_ledger l set payout_id = v_id
      where l.driver_id = r.driver_id and l.payout_id is null and l.earned_at < private.pay_week_start();
  end loop;
  return query
    update private.driver_payouts p set
      attempt = p.attempt + case when p.status = 'failed' then 1 else 0 end,
      status = 'new', failure = null, leased_until = now() + interval '10 minutes'
    from private.driver_payout_accounts a
    where a.driver_id = p.driver_id and a.live = p.live and a.ready and p.live = p_live
      and p.status <> 'sent' and (p.leased_until is null or p.leased_until < now())
    returning p.id, a.stripe_account_id, p.amount_cents, p.attempt;
end;
$$;

create or replace function public.finish_driver_payout(p_payout uuid, p_attempt integer, p_transfer text, p_failure text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p private.driver_payouts;
  v_key text := 'driver-payout-' || p_payout;
  v_title text;
begin
  select * into p from private.driver_payouts where id = p_payout for update;
  if p.id is null or p.status = 'sent' or p_attempt < p.attempt then return; end if;
  if p_transfer is null then
    update private.driver_payouts set status = 'failed', failure = left(coalesce(p_failure, 'Stripe refused it'), 200), leased_until = null where id = p.id;
    perform public.record_backend_error('driver-payout', 'A driver payout failed. It is tried again tomorrow.', null, jsonb_build_object('payout', p.id::text, 'reason', left(coalesce(p_failure, ''), 200)));
    return;
  end if;
  update private.driver_payouts set status = 'sent', stripe_transfer_id = p_transfer, sent_at = now(), failure = null, leased_until = null where id = p.id;
  if exists (select 1 from auth.users u where u.id = p.driver_id) then
    v_title := 'You''ve been paid $' || to_char(p.amount_cents / 100.0, 'FM999990.00');
    insert into public.push_dispatches (dedupe_key, user_id, title, body, icon, url, inbox_at, attempt_count, next_attempt_at)
    values (v_key, p.driver_id, v_title, 'Stripe is sending it to your bank.', 'wallet', '/earnings/pay', now(), 1, now()) on conflict (dedupe_key) do nothing;
    if found then
      insert into public.notifications (user_id, title, body, icon, url, dedupe_key) values (p.driver_id, v_title, 'Stripe is sending it to your bank.', 'wallet', '/earnings/pay', v_key);
    end if;
  end if;
end;
$$;

/* What Rapidual owes drivers right now, for Numbers. */
create or replace function public.owed_to_drivers_cents()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  perform private.post_earnings();
  return (select coalesce(sum(l.amount_cents), 0) from private.driver_ledger l left join private.driver_payouts p on p.id = l.payout_id where p.id is null or p.status <> 'sent');
end;
$$;

/* Every morning. Calls run-driver-payouts only when there's someone to pay. */
create or replace function public.driver_payouts_tick()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_body jsonb;
begin
  -- Even when payouts are off, so the record is written close to when it was earned.
  perform private.post_earnings();
  if not exists (select 1 from public.payout_accounts_due()) then
    return 'nothing due';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'driver_payouts_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'driver_payouts_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    perform public.record_open_backend_error('driver-payout', 'Drivers are due pay, but driver_payouts_url or driver_payouts_secret is not set');
    return 'not set up';
  end if;
  v_body := jsonb_build_object('requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(url := v_url, body := v_body, timeout_milliseconds := 60000,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-job-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')));
  return 'posted';
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.payouts_mode()', 'private.keep_ledger()', 'private.post_before_leaving()', 'private.post_earnings(uuid)', 'private.pay_week_start(timestamptz)',
    'public.my_pay()', 'public.my_trip_pay(date, date)', 'public.owed_to_drivers_cents()',
    'public.payout_account(uuid)', 'public.save_payout_account(uuid, boolean, text, boolean, boolean)', 'public.payout_accounts_due()',
    'public.claim_driver_payouts(boolean)', 'public.finish_driver_payout(uuid, integer, text, text)', 'public.driver_payouts_tick()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['my_pay()', 'my_trip_pay(date, date)', 'owed_to_drivers_cents()'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['payout_account(uuid)', 'save_payout_account(uuid, boolean, text, boolean, boolean)', 'payout_accounts_due()',
    'claim_driver_payouts(boolean)', 'finish_driver_payout(uuid, integer, text, text)', 'driver_payouts_tick()'] loop
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

-- 9 AM in California, 10 in summer.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron is not installed. Drivers will not be paid on their own.';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'driver-payouts';
  perform cron.schedule('driver-payouts', '0 17 * * *', 'select public.driver_payouts_tick()');
end;
$$;
