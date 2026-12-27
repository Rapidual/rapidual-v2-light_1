-- Rolls back 0116. Existing laundry orders stay.

drop trigger if exists laundry_subscriptions_service_zip on public.laundry_subscriptions;
drop trigger if exists b2b_locations_service_zip on public.b2b_locations;

-- Functions that return a table type must go before that table.
drop function if exists public.upsert_recurring_occurrence(text, uuid, uuid, uuid, date, date, text, integer, text);
drop function if exists public.redeem_prepaid_bags(uuid, integer, text, uuid);

drop table if exists public.recurring_pickup_occurrences;
drop table if exists public.b2b_invoices;
drop table if exists public.b2b_locations;
drop table if exists public.b2b_accounts;
drop table if exists public.prepaid_bag_ledger;
drop table if exists public.prepaid_bag_bundles;
drop table if exists public.subscription_skips;
drop table if exists public.subscription_members;
drop table if exists public.laundry_subscriptions;

drop function if exists public.recurring_subscriptions();
drop function if exists private.subscription_member(uuid);
drop function if exists private.require_service_zip();

delete from public.app_settings where key = 'recurring_subscriptions';
