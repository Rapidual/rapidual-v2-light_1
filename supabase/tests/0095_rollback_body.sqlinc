-- Rolls back 0095. Addresses people removed show again.
drop policy if exists "removed addresses are gone for their owner" on public.addresses;
drop function if exists public.remove_address(uuid);
drop function if exists public.address_removed(uuid);
drop table if exists private.removed_addresses;
