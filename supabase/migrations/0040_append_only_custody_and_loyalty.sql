-- B-300, B-298, B-301. Custody evidence and points a member cannot rewrite.
--
-- B-300. "own custody photos" (0001) is FOR ALL, so a customer could update or
-- delete the photo row that proves the state of a bag. Members keep SELECT and
-- INSERT. delete-account removes rows through anonymize_deleted_account and the
-- service role, which this does not touch.
--
-- The same INSERT accepted any storage_path. delete-account removes every file
-- named by a row on the caller's orders with the service role, so a row that
-- named another customer's file would delete it. The path must now sit in the
-- caller's own folder for that order, which is what both apps already write:
-- <user id>/<order id>/<stage>-<ms>.jpg.
--
-- B-298, B-301. "own ledger" (0003) is FOR ALL, so a customer could insert any
-- number of points, or edit and delete the history behind a balance. Members
-- keep SELECT. Only the service role writes.
--
-- The repo also used B-298 for the MAINTAIN privilege 0038 left on profiles
-- (PG17: LOCK TABLE, REINDEX). It is revoked here too.

-- ── Custody photos ─────────────────────────────────────────
drop policy if exists "own custody photos" on public.custody_photos;
drop policy if exists "member reads own custody photos" on public.custody_photos;
drop policy if exists "member adds own custody photos" on public.custody_photos;

create policy "member reads own custody photos" on public.custody_photos
  for select to authenticated
  using (exists (
    select 1 from public.orders o
    where o.id = custody_photos.order_id and o.user_id = auth.uid()
  ));

create policy "member adds own custody photos" on public.custody_photos
  for insert to authenticated
  with check (
    captured_by = 'customer'
    and split_part(storage_path, '/', 1) = auth.uid()::text
    and split_part(storage_path, '/', 2) = order_id::text
    and split_part(storage_path, '/', 3) <> ''
    and position('..' in storage_path) = 0
    and exists (
      select 1 from public.orders o
      where o.id = custody_photos.order_id and o.user_id = auth.uid()
    )
  );

-- "staff reads custody photos" and "staff inserts custody photos" (0005) stay.
-- REVOKE ALL covers MAINTAIN on PG17 and parses on older servers.
revoke all on table public.custody_photos from public, anon, authenticated;
grant select, insert on table public.custody_photos to authenticated;

comment on table public.custody_photos is
  'Append-only for members and staff. UPDATE and DELETE are service_role only.';

-- ── Loyalty ledger ─────────────────────────────────────────
drop policy if exists "own ledger" on public.loyalty_ledger;
drop policy if exists "member reads own ledger" on public.loyalty_ledger;

create policy "member reads own ledger" on public.loyalty_ledger
  for select to authenticated
  using (auth.uid() = user_id);

revoke all on table public.loyalty_ledger from public, anon, authenticated;
grant select on table public.loyalty_ledger to authenticated;

comment on table public.loyalty_ledger is
  'Append-only points history. The balance is sum(delta). Only service_role writes.';

-- ── Profiles: the privilege 0038 deferred ──────────────────
do $$
begin
  if current_setting('server_version_num')::int >= 170000 then
    execute 'revoke maintain on table public.profiles from public, anon, authenticated';
  end if;
end;
$$;
