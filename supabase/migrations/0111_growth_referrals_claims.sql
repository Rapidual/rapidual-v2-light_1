-- Growth, referrals, post-delivery reviews, and 48-hour / $100 claims.
-- Off until app_settings.growth_referrals_claims.enabled is true.
--
-- Main ends at 0106. This file is 0111. Do not renumber it.
--
-- While the switch is off, existing referral, rating, and laundry-care paths
-- stay as they are. The tables exist so a later switch-on needs no second
-- migration. Credits live on an append-only ledger. A lost or damaged claim
-- cannot pass $100 on one order. A rewash or refund is refused after 48 hours
-- from delivery.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0111_growth_referrals_claims.sql

insert into public.app_settings (key, value) values
  ('growth_referrals_claims', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.growth_referrals_claims()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'growth_referrals_claims'), false);
$$;

revoke all on function public.growth_referrals_claims() from public, anon;
grant execute on function public.growth_referrals_claims() to authenticated, service_role;

-- ── Referral codes ─────────────────────────────────────────
create table if not exists public.referral_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique,
  created_at timestamptz not null default now(),
  constraint referral_codes_code_format check (code ~ '^[A-HJKMNP-Z2-9]{6}$')
);

comment on table public.referral_codes is
  'One share code per customer. The public link is https://rapidual.com/r/<code>.';

create table if not exists public.referral_redemptions (
  id uuid primary key default gen_random_uuid(),
  referee_id uuid not null unique references auth.users (id) on delete cascade,
  referrer_id uuid not null references auth.users (id) on delete cascade,
  code text not null,
  status text not null default 'pending' check (status in ('pending', 'unlocked')),
  idempotency_key text unique,
  redeemed_at timestamptz not null default now(),
  unlocked_at timestamptz,
  first_order_id uuid references public.orders (id) on delete set null,
  constraint referral_redemptions_not_self check (referee_id <> referrer_id),
  constraint referral_redemptions_unlock_pair check (
    (status = 'pending' and unlocked_at is null and first_order_id is null)
    or (status = 'unlocked' and unlocked_at is not null)
  )
);

comment on table public.referral_redemptions is
  'One redemption per new customer. Credit unlocks on the referee''s first completed order.';

create index if not exists referral_redemptions_referrer_idx
  on public.referral_redemptions (referrer_id, redeemed_at desc);

-- ── Append-only credit ledger ──────────────────────────────
create table if not exists public.customer_credits_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  cents integer not null check (cents <> 0),
  reason text not null check (reason in ('referral_give', 'referral_get', 'redeem', 'adjust')),
  redemption_id uuid references public.referral_redemptions (id) on delete set null,
  order_id uuid references public.orders (id) on delete set null,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

comment on table public.customer_credits_ledger is
  'Append-only credit balance. The balance is the sum of cents. Rows are never updated or deleted.';

create index if not exists customer_credits_ledger_user_idx
  on public.customer_credits_ledger (user_id, created_at desc);

create or replace function private.credits_ledger_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'The credit ledger is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists customer_credits_ledger_no_update on public.customer_credits_ledger;
create trigger customer_credits_ledger_no_update
  before update or delete on public.customer_credits_ledger
  for each row execute function private.credits_ledger_append_only();

-- ── Post-delivery reviews ──────────────────────────────────
create table if not exists public.post_delivery_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  stars integer not null check (stars between 1 and 5),
  tip_cents integer not null default 0 check (tip_cents >= 0 and tip_cents <= 10000),
  issue_report text check (issue_report is null or length(btrim(issue_report)) between 2 and 500),
  route text not null check (route in ('app_store', 'support')),
  created_at timestamptz not null default now(),
  constraint post_delivery_reviews_route_matches check (
    (route = 'app_store' and stars = 5 and issue_report is null)
    or (route = 'support' and (stars <= 4 or issue_report is not null))
  )
);

comment on table public.post_delivery_reviews is
  '5 stars go to the App Store prompt. 4 stars or fewer, or an issue report, go to Thomas privately.';

-- ── Customer claims ────────────────────────────────────────
create table if not exists public.customer_claims (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('rewash', 'refund', 'lost_damaged')),
  amount_cents integer not null default 0 check (amount_cents >= 0),
  details text not null check (length(btrim(details)) between 2 and 500),
  photo_paths text[] not null default '{}',
  photo_meta jsonb not null default '[]'::jsonb,
  delivered_at timestamptz not null,
  eligible_until timestamptz not null,
  status text not null default 'founder_review'
    check (status in ('submitted', 'founder_review', 'approved', 'denied', 'resolved')),
  resolution_notes text check (resolution_notes is null or length(btrim(resolution_notes)) between 2 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_claims_lost_damaged_cap check (
    type <> 'lost_damaged' or (amount_cents between 1 and 10000)
  ),
  constraint customer_claims_rewash_refund_window check (
    type = 'lost_damaged' or created_at < delivered_at + interval '48 hours'
  )
);

comment on table public.customer_claims is
  '48-hour rewash or refund, and lost or damaged coverage up to $100 an order. Founder review queue.';

create index if not exists customer_claims_user_idx
  on public.customer_claims (user_id, created_at desc);
create index if not exists customer_claims_queue_idx
  on public.customer_claims (status, created_at)
  where status in ('submitted', 'founder_review');
create unique index if not exists customer_claims_one_care
  on public.customer_claims (order_id)
  where type in ('rewash', 'refund') and status <> 'denied';

create or replace function private.customer_claims_cap()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_already integer;
begin
  if new.type = 'lost_damaged' then
    select coalesce(sum(c.amount_cents), 0) into v_already
    from public.customer_claims c
    where c.order_id = new.order_id
      and c.type = 'lost_damaged'
      and c.status <> 'denied'
      and (tg_op = 'INSERT' or c.id <> new.id);
    if v_already + new.amount_cents > 10000 then
      raise exception 'Lost or damaged items are covered up to $100 an order' using errcode = 'P0001';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists customer_claims_cap on public.customer_claims;
create trigger customer_claims_cap
  before insert or update on public.customer_claims
  for each row execute function private.customer_claims_cap();

-- ── Claim photos ───────────────────────────────────────────
insert into storage.buckets (id, name, public) values ('claim-photos', 'claim-photos', false)
on conflict (id) do nothing;
-- Older copies of the storage schema don't have these columns.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    execute $q$update storage.buckets set file_size_limit = 8388608, allowed_mime_types = array['image/jpeg', 'image/png'] where id = 'claim-photos'$q$;
  end if;
end;
$$;

drop policy if exists "own claim photos read" on storage.objects;
create policy "own claim photos read" on storage.objects
  for select to authenticated
  using (bucket_id = 'claim-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "own claim photos write" on storage.objects;
create policy "own claim photos write" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'claim-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ── Row-level security ─────────────────────────────────────
alter table public.referral_codes enable row level security;
alter table public.referral_redemptions enable row level security;
alter table public.customer_credits_ledger enable row level security;
alter table public.post_delivery_reviews enable row level security;
alter table public.customer_claims enable row level security;

revoke all on table public.referral_codes, public.referral_redemptions, public.customer_credits_ledger,
  public.post_delivery_reviews, public.customer_claims from public, anon, authenticated;
grant select on table public.referral_codes, public.referral_redemptions, public.customer_credits_ledger,
  public.post_delivery_reviews, public.customer_claims to authenticated;
grant all on table public.referral_codes, public.referral_redemptions, public.customer_credits_ledger,
  public.post_delivery_reviews, public.customer_claims to service_role;

drop policy if exists "own referral code" on public.referral_codes;
create policy "own referral code" on public.referral_codes
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "own referral redemption" on public.referral_redemptions;
create policy "own referral redemption" on public.referral_redemptions
  for select to authenticated
  using (referee_id = auth.uid() or referrer_id = auth.uid() or public.is_admin());

drop policy if exists "own credit ledger" on public.customer_credits_ledger;
create policy "own credit ledger" on public.customer_credits_ledger
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "own post-delivery review" on public.post_delivery_reviews;
create policy "own post-delivery review" on public.post_delivery_reviews
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "own customer claim" on public.customer_claims;
create policy "own customer claim" on public.customer_claims
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

revoke all on function private.credits_ledger_append_only() from public, anon, authenticated;
revoke all on function private.customer_claims_cap() from public, anon, authenticated;
