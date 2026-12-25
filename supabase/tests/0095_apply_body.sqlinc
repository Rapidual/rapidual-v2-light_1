-- Someone can take a saved address off their account, unless something is still going there.
-- An order always keeps its address, so one that was ever used is hidden from its owner and not deleted.

create table if not exists private.removed_addresses (
  address_id uuid primary key references public.addresses (id) on delete cascade,
  removed_at timestamptz not null default now()
);
alter table private.removed_addresses enable row level security;
revoke all on table private.removed_addresses from public, anon, authenticated;
comment on table private.removed_addresses is 'Addresses their owner removed. Finished orders still need the row.';

create or replace function public.address_removed(p_address uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from private.removed_addresses r where r.address_id = p_address) $$;

/* Only narrows what an owner sees. A driver and an admin read by their own rules. */
drop policy if exists "removed addresses are gone for their owner" on public.addresses;
create policy "removed addresses are gone for their owner" on public.addresses as restrictive for select to authenticated
  using (user_id <> auth.uid() or not public.address_removed(id));

create or replace function public.remove_address(p_address uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  perform 1 from public.addresses a where a.id = p_address and a.user_id = auth.uid() for update;
  if not found then return; end if;  -- Gone already, or never theirs.
  if exists (select 1 from public.orders o where o.address_id = p_address and o.stage <> 'delivered')
    or exists (select 1 from public.jobs j where j.address_id = p_address and j.state not in ('delivered', 'canceled', 'expired'))
    or exists (select 1 from public.retail_orders r where r.address_id = p_address and r.status in ('pending_payment', 'paid', 'out_for_delivery'))
    or exists (select 1 from public.stops s where s.address_id = p_address and s.status in ('pending', 'enroute')) then
    raise exception 'An order is still using this address. You can remove it once that''s done.' using errcode = 'P0001', hint = 'said';
  end if;
  insert into private.removed_addresses (address_id) values (p_address) on conflict do nothing;
end;
$$;
revoke all on function public.remove_address(uuid), public.address_removed(uuid) from public, anon;
grant execute on function public.remove_address(uuid), public.address_removed(uuid) to authenticated, service_role;
