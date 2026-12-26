-- Recurring laundry subscriptions, prepaid bag bundles, and B2B commercial accounts.
-- Off until app_settings.recurring_subscriptions.enabled is true.
--
-- Main ends at 0110. Open pull requests hold 0111 through 0114. 0115 is held for
-- parallel work. This file is 0116.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0116_subscriptions_b2b_engine.sql

insert into public.app_settings (key, value) values
  ('recurring_subscriptions', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.recurring_subscriptions()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'recurring_subscriptions'), false);
$$;

revoke all on function public.recurring_subscriptions() from public, anon;
grant execute on function public.recurring_subscriptions() to authenticated, service_role;

create table if not exists public.laundry_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'paused', 'canceled')),
  cadence text not null check (cadence in ('weekly', 'biweekly')),
  pickup_weekday integer not null check (pickup_weekday between 1 and 5),
  window_id text not null check (window_id in ('am-8', 'mid', 'aft')),
  bags_per_pickup integer not null check (bags_per_pickup between 1 and 20),
  address_id uuid references public.addresses (id) on delete set null,
  zip text not null check (zip ~ '^[0-9]{5}$'),
  discount_bps integer not null default 0 check (discount_bps between 0 and 10000),
  discount_cents integer not null default 0 check (discount_cents >= 0),
  paused_until date,
  anchor_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists laundry_subscriptions_user on public.laundry_subscriptions (user_id, status);
create unique index if not exists laundry_subscriptions_one_active
  on public.laundry_subscriptions (user_id) where status in ('active', 'paused');

create table if not exists public.subscription_members (
  subscription_id uuid not null references public.laundry_subscriptions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (subscription_id, user_id)
);
create index if not exists subscription_members_user on public.subscription_members (user_id);

create table if not exists public.subscription_skips (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.laundry_subscriptions (id) on delete cascade,
  pickup_on date not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (subscription_id, pickup_on)
);

create table if not exists public.prepaid_bag_bundles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  bags_purchased integer not null check (bags_purchased > 0),
  bags_remaining integer not null check (bags_remaining >= 0),
  price_cents integer not null check (price_cents >= 0),
  expires_on date,
  created_at timestamptz not null default now(),
  check (bags_remaining <= bags_purchased)
);
create index if not exists prepaid_bag_bundles_user on public.prepaid_bag_bundles (user_id);

create table if not exists public.prepaid_bag_ledger (
  id uuid primary key default gen_random_uuid(),
  bundle_id uuid not null references public.prepaid_bag_bundles (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('purchase', 'redeem', 'refund', 'expire', 'adjust')),
  bags_delta integer not null check (bags_delta <> 0),
  remaining_after integer not null check (remaining_after >= 0),
  idempotency_key text not null check (length(idempotency_key) between 1 and 120),
  occurrence_id uuid,
  created_at timestamptz not null default now(),
  unique (bundle_id, idempotency_key)
);
create index if not exists prepaid_bag_ledger_bundle on public.prepaid_bag_ledger (bundle_id, created_at);

create table if not exists public.b2b_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  org_name text not null check (length(btrim(org_name)) between 2 and 120),
  org_type text not null check (org_type in ('airbnb', 'gym', 'salon', 'boutique_hotel', 'other')),
  pricing_kind text not null check (pricing_kind in ('per_bag', 'flat_monthly')),
  per_bag_cents integer check (per_bag_cents is null or per_bag_cents > 0),
  flat_monthly_cents integer check (flat_monthly_cents is null or flat_monthly_cents > 0),
  terms text not null check (terms in ('net15', 'net30')),
  stripe_customer_id text,
  status text not null default 'active' check (status in ('active', 'paused', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (pricing_kind = 'per_bag' and per_bag_cents is not null and flat_monthly_cents is null)
    or (pricing_kind = 'flat_monthly' and flat_monthly_cents is not null and per_bag_cents is null)
  )
);
create index if not exists b2b_accounts_owner on public.b2b_accounts (owner_user_id);

create table if not exists public.b2b_locations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.b2b_accounts (id) on delete cascade,
  label text not null default 'Location',
  line1 text not null,
  city text not null,
  zip text not null check (zip ~ '^[0-9]{5}$'),
  pickup_weekday integer not null check (pickup_weekday between 1 and 5),
  window_id text not null check (window_id in ('am-8', 'mid', 'aft')),
  bags_per_pickup integer not null check (bags_per_pickup > 0),
  cadence text not null default 'weekly' check (cadence in ('weekly', 'biweekly')),
  anchor_date date not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists b2b_locations_account on public.b2b_locations (account_id);

create table if not exists public.b2b_invoices (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.b2b_accounts (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  terms text not null check (terms in ('net15', 'net30')),
  amount_cents integer not null check (amount_cents >= 0),
  bags integer not null default 0 check (bags >= 0),
  stripe_invoice_id text,
  payload jsonb not null default '{}'::jsonb,
  statement jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'open', 'paid', 'void')),
  created_at timestamptz not null default now(),
  unique (account_id, period_start, period_end),
  check (period_end >= period_start)
);

create table if not exists public.recurring_pickup_occurrences (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('consumer', 'b2b')),
  source_id uuid not null,
  location_id uuid references public.b2b_locations (id) on delete set null,
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  pickup_on date not null,
  return_on date not null,
  window_id text not null check (window_id in ('am-8', 'mid', 'aft')),
  bags integer not null check (bags > 0),
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'skipped', 'canceled')),
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  unique (source, source_id, pickup_on)
);
create index if not exists recurring_pickup_occurrences_day on public.recurring_pickup_occurrences (pickup_on, status);
create index if not exists recurring_pickup_occurrences_owner on public.recurring_pickup_occurrences (owner_user_id, pickup_on);

comment on table public.laundry_subscriptions is 'Consumer weekly or bi-weekly laundry plans. Writes go through subscriptions-manager.';
comment on table public.prepaid_bag_ledger is 'Append-only prepaid bag credits and redemptions. remaining_after is the balance after this row.';
comment on table public.b2b_accounts is 'Orange County commercial laundry accounts billed net-15 or net-30.';
comment on table public.recurring_pickup_occurrences is 'Idempotent upcoming pickup drafts generated from active consumer and B2B schedules.';

alter table public.laundry_subscriptions enable row level security;
alter table public.subscription_members enable row level security;
alter table public.subscription_skips enable row level security;
alter table public.prepaid_bag_bundles enable row level security;
alter table public.prepaid_bag_ledger enable row level security;
alter table public.b2b_accounts enable row level security;
alter table public.b2b_locations enable row level security;
alter table public.b2b_invoices enable row level security;
alter table public.recurring_pickup_occurrences enable row level security;

revoke all on table
  public.laundry_subscriptions,
  public.subscription_members,
  public.subscription_skips,
  public.prepaid_bag_bundles,
  public.prepaid_bag_ledger,
  public.b2b_accounts,
  public.b2b_locations,
  public.b2b_invoices,
  public.recurring_pickup_occurrences
from public, anon, authenticated;

grant select on table
  public.laundry_subscriptions,
  public.subscription_members,
  public.subscription_skips,
  public.prepaid_bag_bundles,
  public.prepaid_bag_ledger,
  public.b2b_accounts,
  public.b2b_locations,
  public.b2b_invoices,
  public.recurring_pickup_occurrences
to authenticated;

grant all on table
  public.laundry_subscriptions,
  public.subscription_members,
  public.subscription_skips,
  public.prepaid_bag_bundles,
  public.prepaid_bag_ledger,
  public.b2b_accounts,
  public.b2b_locations,
  public.b2b_invoices,
  public.recurring_pickup_occurrences
to service_role;

create or replace function private.subscription_member(p_subscription uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.subscription_members m
    where m.subscription_id = p_subscription and m.user_id = (select auth.uid())
  ) or exists (
    select 1 from public.laundry_subscriptions s
    where s.id = p_subscription and s.user_id = (select auth.uid())
  );
$$;

revoke all on function private.subscription_member(uuid) from public, anon, authenticated;

drop policy if exists "household reads laundry subscriptions" on public.laundry_subscriptions;
create policy "household reads laundry subscriptions" on public.laundry_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()) or private.subscription_member(id) or public.is_admin());

drop policy if exists "household reads subscription members" on public.subscription_members;
create policy "household reads subscription members" on public.subscription_members
  for select to authenticated
  using (private.subscription_member(subscription_id) or public.is_admin());

drop policy if exists "household reads subscription skips" on public.subscription_skips;
create policy "household reads subscription skips" on public.subscription_skips
  for select to authenticated
  using (private.subscription_member(subscription_id) or public.is_admin());

drop policy if exists "owner reads prepaid bundles" on public.prepaid_bag_bundles;
create policy "owner reads prepaid bundles" on public.prepaid_bag_bundles
  for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

drop policy if exists "owner reads prepaid ledger" on public.prepaid_bag_ledger;
create policy "owner reads prepaid ledger" on public.prepaid_bag_ledger
  for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

drop policy if exists "owner reads b2b accounts" on public.b2b_accounts;
create policy "owner reads b2b accounts" on public.b2b_accounts
  for select to authenticated
  using (owner_user_id = (select auth.uid()) or public.is_admin());

drop policy if exists "owner reads b2b locations" on public.b2b_locations;
create policy "owner reads b2b locations" on public.b2b_locations
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.b2b_accounts a
      where a.id = account_id and a.owner_user_id = (select auth.uid())
    )
  );

drop policy if exists "owner reads b2b invoices" on public.b2b_invoices;
create policy "owner reads b2b invoices" on public.b2b_invoices
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.b2b_accounts a
      where a.id = account_id and a.owner_user_id = (select auth.uid())
    )
  );

drop policy if exists "owner reads recurring occurrences" on public.recurring_pickup_occurrences;
create policy "owner reads recurring occurrences" on public.recurring_pickup_occurrences
  for select to authenticated
  using (owner_user_id = (select auth.uid()) or public.is_admin());

drop policy if exists "service role writes laundry subscriptions" on public.laundry_subscriptions;
create policy "service role writes laundry subscriptions" on public.laundry_subscriptions
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes subscription members" on public.subscription_members;
create policy "service role writes subscription members" on public.subscription_members
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes subscription skips" on public.subscription_skips;
create policy "service role writes subscription skips" on public.subscription_skips
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes prepaid bundles" on public.prepaid_bag_bundles;
create policy "service role writes prepaid bundles" on public.prepaid_bag_bundles
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes prepaid ledger" on public.prepaid_bag_ledger;
create policy "service role writes prepaid ledger" on public.prepaid_bag_ledger
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes b2b accounts" on public.b2b_accounts;
create policy "service role writes b2b accounts" on public.b2b_accounts
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes b2b locations" on public.b2b_locations;
create policy "service role writes b2b locations" on public.b2b_locations
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes b2b invoices" on public.b2b_invoices;
create policy "service role writes b2b invoices" on public.b2b_invoices
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes recurring occurrences" on public.recurring_pickup_occurrences;
create policy "service role writes recurring occurrences" on public.recurring_pickup_occurrences
  for all to service_role using (true) with check (true);

create or replace function private.require_service_zip()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (select 1 from public.service_area_zips z where z.zip = new.zip and z.active) then
    raise exception 'ZIP is outside the Orange County service area' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists laundry_subscriptions_service_zip on public.laundry_subscriptions;
create trigger laundry_subscriptions_service_zip
  before insert or update of zip on public.laundry_subscriptions
  for each row execute function private.require_service_zip();

drop trigger if exists b2b_locations_service_zip on public.b2b_locations;
create trigger b2b_locations_service_zip
  before insert or update of zip on public.b2b_locations
  for each row execute function private.require_service_zip();

create or replace function public.redeem_prepaid_bags(
  p_bundle uuid,
  p_bags integer,
  p_idempotency text,
  p_occurrence uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bundle public.prepaid_bag_bundles%rowtype;
  v_existing public.prepaid_bag_ledger%rowtype;
  v_next integer;
begin
  perform private.server_only();
  if p_bags is null or p_bags < 1 then
    raise exception 'redeem at least one bag' using errcode = '22023';
  end if;
  select * into v_existing from public.prepaid_bag_ledger
    where bundle_id = p_bundle and idempotency_key = p_idempotency;
  if found then
    return jsonb_build_object('ok', true, 'replay', true, 'remaining', v_existing.remaining_after);
  end if;
  select * into v_bundle from public.prepaid_bag_bundles where id = p_bundle for update;
  if not found then
    raise exception 'prepaid bundle not found' using errcode = 'P0002';
  end if;
  if v_bundle.expires_on is not null and v_bundle.expires_on < (timezone('America/Los_Angeles', now()))::date then
    return jsonb_build_object('ok', false, 'code', 'bundle_expired');
  end if;
  if v_bundle.bags_remaining < p_bags then
    return jsonb_build_object('ok', false, 'code', 'insufficient_bags', 'remaining', v_bundle.bags_remaining);
  end if;
  v_next := v_bundle.bags_remaining - p_bags;
  update public.prepaid_bag_bundles set bags_remaining = v_next where id = p_bundle;
  insert into public.prepaid_bag_ledger (
    bundle_id, user_id, kind, bags_delta, remaining_after, idempotency_key, occurrence_id
  ) values (
    p_bundle, v_bundle.user_id, 'redeem', -p_bags, v_next, p_idempotency, p_occurrence
  );
  return jsonb_build_object('ok', true, 'replay', false, 'remaining', v_next);
end;
$$;

revoke all on function public.redeem_prepaid_bags(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.redeem_prepaid_bags(uuid, integer, text, uuid) to service_role;

create or replace function public.upsert_recurring_occurrence(
  p_source text,
  p_source_id uuid,
  p_location uuid,
  p_owner uuid,
  p_pickup date,
  p_return date,
  p_window text,
  p_bags integer,
  p_key text
)
returns public.recurring_pickup_occurrences
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.recurring_pickup_occurrences%rowtype;
begin
  perform private.server_only();
  insert into public.recurring_pickup_occurrences (
    source, source_id, location_id, owner_user_id, pickup_on, return_on, window_id, bags, status, idempotency_key
  ) values (
    p_source, p_source_id, p_location, p_owner, p_pickup, p_return, p_window, p_bags, 'draft', p_key
  )
  on conflict (idempotency_key) do update set idempotency_key = excluded.idempotency_key
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.upsert_recurring_occurrence(text, uuid, uuid, uuid, date, date, text, integer, text) from public, anon, authenticated;
grant execute on function public.upsert_recurring_occurrence(text, uuid, uuid, uuid, date, date, text, integer, text) to service_role;
