-- Which laundry updates a person wants on their phone.
--
-- A muted update still goes in the in-app list. Charges, driver work, and
-- anything that needs an answer aren't on this list, so they can't be muted.
-- send-push reads it. If it can't be read, the push goes out.

create table if not exists public.notification_choices (
  user_id uuid primary key references auth.users (id) on delete cascade,
  muted text[] not null default '{}' check (
    muted <@ array['laundry.picked_up', 'laundry.at_washhq', 'laundry.out_for_return', 'laundry.delivered']
    and array_position(muted, null) is null
  ),
  updated_at timestamptz not null default now()
);
comment on table public.notification_choices is 'No row means everything is on. Deleted with the account.';

alter table public.notification_choices enable row level security;
revoke all on table public.notification_choices from public, anon, authenticated;
-- The app saves with an upsert, which writes user_id too. The policies keep it their own.
grant select, insert, update on table public.notification_choices to authenticated;
grant all on table public.notification_choices to service_role;

drop policy if exists "own choices" on public.notification_choices;
create policy "own choices" on public.notification_choices for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "add own choices" on public.notification_choices;
create policy "add own choices" on public.notification_choices for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "change own choices" on public.notification_choices;
create policy "change own choices" on public.notification_choices for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
