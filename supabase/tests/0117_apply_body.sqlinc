-- Retailer and driver settlements, Connect payouts, daily Stripe reconciliation,
-- California sales-tax liability, and 1099-NEC rollups.
--
-- Main ends at 0113. Open pull requests hold 0112 and 0114 through 0116. This file is 0117.
--
-- Off until app_settings.settlements_engine.enabled is true. Existing driver and
-- partner payout paths stay as they are while the switch is off.
--
-- Ledger rows are append-only. A correction is a new adjustment or clawback.
-- Connect account ids are stored. Bank numbers, tax ids, and Stripe secrets are not.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0117_settlements_payouts_tax.sql

insert into public.app_settings (key, value) values
  ('settlements_engine', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.settlements_engine_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'settlements_engine'), false);
$$;
revoke all on function public.settlements_engine_enabled() from public, anon;
grant execute on function public.settlements_engine_enabled() to authenticated, service_role;

create table if not exists public.connect_accounts (
  id uuid primary key default gen_random_uuid(),
  payee_kind text not null check (payee_kind in ('retailer', 'driver')),
  payee_id uuid not null,
  stripe_account_id text not null unique check (stripe_account_id ~ '^acct_[A-Za-z0-9_]+$'),
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  details_submitted boolean not null default false,
  live boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (payee_kind, payee_id, live)
);
create index if not exists connect_accounts_payee on public.connect_accounts (payee_kind, payee_id);

create table if not exists public.payout_batches (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique check (length(idempotency_key) between 8 and 200),
  schedule text not null check (schedule in ('weekly', 'instant')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  status text not null default 'draft' check (status in ('draft', 'ready', 'submitted', 'paid', 'failed', 'dry_run')),
  dry_run boolean not null default true,
  item_count integer not null default 0 check (item_count >= 0),
  total_cents integer not null default 0 check (total_cents >= 0),
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  check (period_end >= period_start)
);

create table if not exists public.payout_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.payout_batches (id) on delete restrict,
  payee_kind text not null check (payee_kind in ('retailer', 'driver')),
  payee_id uuid not null,
  amount_cents integer not null check (amount_cents > 0),
  stripe_account_id text,
  stripe_transfer_id text unique,
  status text not null default 'ready' check (status in ('ready', 'submitted', 'paid', 'failed', 'skipped')),
  failure text check (failure is null or length(failure) <= 200),
  created_at timestamptz not null default now(),
  unique (batch_id, payee_kind, payee_id)
);
create index if not exists payout_items_payee on public.payout_items (payee_kind, payee_id, created_at desc);

create table if not exists public.settlement_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('credit', 'debit', 'adjustment', 'clawback', 'payout')),
  source text not null unique check (length(source) between 3 and 200),
  payee_kind text check (payee_kind is null or payee_kind in ('retailer', 'driver')),
  payee_id uuid,
  order_id uuid,
  amount_cents integer not null,
  hold_reason text check (hold_reason is null or hold_reason in ('refund_window', 'dispute')),
  hold_until timestamptz,
  released_at timestamptz,
  payout_item_id uuid references public.payout_items (id) on delete restrict,
  memo text not null check (length(memo) between 1 and 300),
  lines jsonb not null,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (jsonb_typeof(lines) = 'array')
);
create index if not exists settlement_ledger_payee on public.settlement_ledger_entries (payee_kind, payee_id, occurred_at desc);
create index if not exists settlement_ledger_hold on public.settlement_ledger_entries (hold_until) where hold_reason is not null and released_at is null;

create table if not exists public.reconciliation_runs (
  id uuid primary key default gen_random_uuid(),
  as_of timestamptz not null,
  status text not null default 'running' check (status in ('running', 'balanced', 'discrepancies', 'failed')),
  matched_count integer not null default 0 check (matched_count >= 0),
  discrepancy_count integer not null default 0 check (discrepancy_count >= 0),
  internal_total_cents integer not null default 0,
  stripe_total_cents integer not null default 0,
  report jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists public.reconciliation_discrepancies (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.reconciliation_runs (id) on delete cascade,
  kind text not null check (kind in ('penny', 'missing_transfer', 'unexpected_stripe', 'unexpected_dispute', 'unexpected_refund', 'amount_mismatch')),
  internal_id text,
  stripe_id text,
  internal_cents integer,
  stripe_cents integer,
  detail text not null check (length(detail) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists reconciliation_discrepancies_run on public.reconciliation_discrepancies (run_id, kind);

create table if not exists public.tax_1099_rollups (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null,
  tax_year integer not null check (tax_year between 2024 and 2100),
  earnings_cents integer not null default 0 check (earnings_cents >= 0),
  tips_cents integer not null default 0 check (tips_cents >= 0),
  prop22_cents integer not null default 0 check (prop22_cents >= 0),
  paid_cents integer not null default 0 check (paid_cents >= 0),
  meets_threshold boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (driver_id, tax_year)
);

comment on table public.connect_accounts is 'Stripe Connect Express accounts for retailers and drivers. No bank or tax-id columns.';
comment on table public.settlement_ledger_entries is 'Append-only double-entry settlement journal. Corrections are new rows.';
comment on table public.payout_batches is 'Idempotent weekly or instant payout batches.';
comment on table public.payout_items is 'One payee amount inside a payout batch.';
comment on table public.reconciliation_runs is 'Daily internal-ledger versus Stripe balance comparison.';
comment on table public.reconciliation_discrepancies is 'Penny, missing-transfer, refund, and dispute flags from a reconciliation run.';
comment on table public.tax_1099_rollups is 'Annual driver earnings rollup. meets_threshold is paid_cents >= 60000.';

alter table public.connect_accounts enable row level security;
alter table public.settlement_ledger_entries enable row level security;
alter table public.payout_batches enable row level security;
alter table public.payout_items enable row level security;
alter table public.reconciliation_runs enable row level security;
alter table public.reconciliation_discrepancies enable row level security;
alter table public.tax_1099_rollups enable row level security;

revoke all on table public.connect_accounts, public.settlement_ledger_entries, public.payout_batches, public.payout_items, public.reconciliation_runs, public.reconciliation_discrepancies, public.tax_1099_rollups from public, anon, authenticated;
grant select on table public.connect_accounts, public.settlement_ledger_entries, public.payout_batches, public.payout_items, public.reconciliation_runs, public.reconciliation_discrepancies, public.tax_1099_rollups to authenticated;
grant all on table public.connect_accounts, public.settlement_ledger_entries, public.payout_batches, public.payout_items, public.reconciliation_runs, public.reconciliation_discrepancies, public.tax_1099_rollups to service_role;

drop policy if exists "payee or admin reads connect accounts" on public.connect_accounts;
create policy "payee or admin reads connect accounts" on public.connect_accounts
  for select to authenticated
  using (
    public.is_admin()
    or (payee_kind = 'driver' and payee_id = auth.uid() and public.is_driver())
    or (payee_kind = 'retailer' and public.runs_store(payee_id))
  );

drop policy if exists "payee or admin reads settlement ledger" on public.settlement_ledger_entries;
create policy "payee or admin reads settlement ledger" on public.settlement_ledger_entries
  for select to authenticated
  using (
    public.is_admin()
    or (payee_kind = 'driver' and payee_id = auth.uid() and public.is_driver())
    or (payee_kind = 'retailer' and payee_id is not null and public.runs_store(payee_id))
  );

drop policy if exists "admin reads payout batches" on public.payout_batches;
create policy "admin reads payout batches" on public.payout_batches
  for select to authenticated
  using (public.is_admin());

drop policy if exists "payee or admin reads payout items" on public.payout_items;
create policy "payee or admin reads payout items" on public.payout_items
  for select to authenticated
  using (
    public.is_admin()
    or (payee_kind = 'driver' and payee_id = auth.uid() and public.is_driver())
    or (payee_kind = 'retailer' and public.runs_store(payee_id))
  );

drop policy if exists "admin reads reconciliation runs" on public.reconciliation_runs;
create policy "admin reads reconciliation runs" on public.reconciliation_runs
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin reads reconciliation discrepancies" on public.reconciliation_discrepancies;
create policy "admin reads reconciliation discrepancies" on public.reconciliation_discrepancies
  for select to authenticated
  using (public.is_admin());

drop policy if exists "driver or admin reads 1099 rollups" on public.tax_1099_rollups;
create policy "driver or admin reads 1099 rollups" on public.tax_1099_rollups
  for select to authenticated
  using (public.is_admin() or (driver_id = auth.uid() and public.is_driver()));

drop policy if exists "service role writes connect accounts" on public.connect_accounts;
create policy "service role writes connect accounts" on public.connect_accounts
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes settlement ledger" on public.settlement_ledger_entries;
create policy "service role writes settlement ledger" on public.settlement_ledger_entries
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes payout batches" on public.payout_batches;
create policy "service role writes payout batches" on public.payout_batches
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes payout items" on public.payout_items;
create policy "service role writes payout items" on public.payout_items
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes reconciliation runs" on public.reconciliation_runs;
create policy "service role writes reconciliation runs" on public.reconciliation_runs
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes reconciliation discrepancies" on public.reconciliation_discrepancies;
create policy "service role writes reconciliation discrepancies" on public.reconciliation_discrepancies
  for all to service_role using (true) with check (true);
drop policy if exists "service role writes 1099 rollups" on public.tax_1099_rollups;
create policy "service role writes 1099 rollups" on public.tax_1099_rollups
  for all to service_role using (true) with check (true);

create or replace function public.keep_settlement_ledger()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Settlement ledger rows cannot be deleted' using errcode = '42501';
  end if;
  if (new.kind, new.source, new.payee_kind, new.payee_id, new.order_id, new.amount_cents, new.hold_reason, new.hold_until, new.memo, new.lines, new.occurred_at)
     is distinct from
     (old.kind, old.source, old.payee_kind, old.payee_id, old.order_id, old.amount_cents, old.hold_reason, old.hold_until, old.memo, old.lines, old.occurred_at)
  then
    raise exception 'Settlement ledger rows cannot be changed' using errcode = '42501';
  end if;
  if old.released_at is not null and new.released_at is distinct from old.released_at then
    raise exception 'A released holdback stays released' using errcode = '42501';
  end if;
  if old.payout_item_id is not null and new.payout_item_id is distinct from old.payout_item_id then
    raise exception 'A paid ledger row stays on its payout' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.keep_settlement_ledger() from public, anon, authenticated;

drop trigger if exists settlement_ledger_keep on public.settlement_ledger_entries;
create trigger settlement_ledger_keep
  before update or delete on public.settlement_ledger_entries
  for each row execute function public.keep_settlement_ledger();
