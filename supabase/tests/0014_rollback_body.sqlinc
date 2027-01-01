-- Manual rollback for 0014_cart_checkout_attempt. Not applied by Supabase.
-- Restores protect_retail_payment_fields from 0004 before dropping the columns.

create or replace function public.protect_retail_payment_fields()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status := 'pending_payment';
    new.stripe_payment_intent_id := null;
    new.subtotal_cents := 0;
    return new;
  end if;

  new.subtotal_cents := old.subtotal_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.user_id := old.user_id;
  if new.status = 'paid' and old.status is distinct from 'paid' then
    new.status := old.status;
  end if;
  if old.status in ('paid', 'out_for_delivery', 'delivered') and new.status = 'pending_payment' then
    new.status := old.status;
  end if;
  return new;
end;
$$;

drop function if exists public.note_legacy_checkout(uuid, text);
drop function if exists public.note_canceled_retail_payment(uuid, uuid, text, integer);
drop function if exists public.note_canceled_retail_payment(uuid, uuid, text);
drop function if exists public.note_canceled_retail_payment(uuid, uuid);
drop function if exists public.attach_retail_payment_intent(uuid, uuid, text);
drop function if exists public.claim_retail_checkout(uuid, text, text, integer, text, jsonb);
drop function if exists public.claim_retail_checkout(uuid, uuid, text, integer, text, jsonb);
drop table if exists private.legacy_checkout_uses;

drop index if exists public.retail_orders_user_checkout_attempt_uidx;
drop index if exists public.retail_orders_abandoned_pending_idx;

alter table public.retail_orders drop column if exists checkout_nonce;
alter table public.retail_orders drop column if exists checkout_pi_attempt;
alter table public.retail_orders drop column if exists checkout_fingerprint;
alter table public.retail_orders drop column if exists checkout_attempt_id;
