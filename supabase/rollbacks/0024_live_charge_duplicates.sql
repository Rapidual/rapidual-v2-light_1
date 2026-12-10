-- Drops only the duplicate-charge check added by 0024.
-- Leaves protect_order_payment_fields and payments_one_live_charge in place.

begin;

drop function if exists public.raise_if_duplicate_live_charges();

commit;
