-- Rolls back 0117. Existing driver and partner payout tables stay.

drop trigger if exists settlement_ledger_keep on public.settlement_ledger_entries;
drop function if exists public.keep_settlement_ledger();
drop function if exists public.settlements_engine_enabled();

drop table if exists public.reconciliation_discrepancies;
drop table if exists public.reconciliation_runs;
drop table if exists public.tax_1099_rollups;
drop table if exists public.settlement_ledger_entries;
drop table if exists public.payout_items;
drop table if exists public.payout_batches;
drop table if exists public.connect_accounts;

delete from public.app_settings where key = 'settlements_engine';
