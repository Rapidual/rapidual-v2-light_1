-- B-251. anon and authenticated could INSERT and UPDATE every profiles column,
-- including is_driver, is_washhq, and is_admin. 0001-0012 never GRANT those
-- privileges. The Supabase database grants them with
-- ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES
-- TO anon, authenticated, service_role, so creating profiles handed out
-- table-level INSERT and UPDATE. 0011 only revokes UPDATE on
-- deletion_pending_at. profiles_lock_roles used to copy the old flag back
-- and return, which looks like a successful write.
--
-- Members may update full_name and phone. That is the only profiles write
-- in the apps (apps/consumer/app/onboarding.tsx). No app or edge function
-- inserts or updates a role column. stripe_customer_id is written by the
-- service role. The three role flags, stripe_customer_id, deletion_pending_at,
-- id, and created_at are not granted back.
--
-- The trigger is the second guard. A non-service caller who actually changes
-- a role flag gets SQLSTATE 42501. service_role, the SQL editor, and
-- handle_new_user (it inserts the default false flags) stay allowed.
-- 0032-0036 belong to other branches. This file is 0037.

revoke insert, update on table public.profiles from public, anon, authenticated;

grant insert (full_name, phone), update (full_name, phone)
  on table public.profiles to authenticated;

create or replace function public.protect_profile_roles()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.is_driver is distinct from false
         or new.is_washhq is distinct from false
         or new.is_admin is distinct from false then
        raise exception 'You cannot change is_driver, is_washhq, or is_admin'
          using errcode = '42501';
      end if;
    elsif new.is_driver is distinct from old.is_driver
       or new.is_washhq is distinct from old.is_washhq
       or new.is_admin is distinct from old.is_admin then
      raise exception 'You cannot change is_driver, is_washhq, or is_admin'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

comment on function public.protect_profile_roles() is
  'Raises 42501 when anon or authenticated changes is_driver, is_washhq, or is_admin. Unchanged flags and service_role writes pass.';
