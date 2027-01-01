-- Puts back the 0001 and 0003 FOR ALL policies and the default grants. After
-- this a member can edit custody rows and mint points again.
-- No transaction of its own. Run under psql -1.

drop policy if exists "member reads own custody photos" on public.custody_photos;
drop policy if exists "member adds own custody photos" on public.custody_photos;
create policy "own custody photos" on public.custody_photos for all
  using (exists (select 1 from public.orders o where o.id = custody_photos.order_id and o.user_id = auth.uid()))
  with check (exists (select 1 from public.orders o where o.id = custody_photos.order_id and o.user_id = auth.uid()));
grant all on table public.custody_photos to anon, authenticated;
comment on table public.custody_photos is null;

drop policy if exists "member reads own ledger" on public.loyalty_ledger;
create policy "own ledger" on public.loyalty_ledger for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant all on table public.loyalty_ledger to anon, authenticated;
comment on table public.loyalty_ledger is null;

do $$
begin
  if current_setting('server_version_num')::int >= 170000 then
    execute 'grant maintain on table public.profiles to anon, authenticated';
  end if;
end;
$$;
