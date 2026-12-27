-- Rolls back 0111. Existing orders, ratings, claims, and friend codes stay.

drop policy if exists "own claim photos read" on storage.objects;
drop policy if exists "own claim photos write" on storage.objects;

drop trigger if exists customer_claims_cap on public.customer_claims;
drop trigger if exists customer_credits_ledger_no_update on public.customer_credits_ledger;

drop table if exists public.customer_claims;
drop table if exists public.post_delivery_reviews;
drop table if exists public.customer_credits_ledger;
drop table if exists public.referral_redemptions;
drop table if exists public.referral_codes;

drop function if exists public.growth_referrals_claims();
drop function if exists private.customer_claims_cap();
drop function if exists private.credits_ledger_append_only();

do $$
begin
  if not exists (select 1 from storage.objects where bucket_id = 'claim-photos') then
    delete from storage.buckets where id = 'claim-photos';
  end if;
exception when others then
  raise notice 'the empty claim-photos bucket stays: %', sqlerrm;
end;
$$;

delete from public.app_settings where key = 'growth_referrals_claims';
