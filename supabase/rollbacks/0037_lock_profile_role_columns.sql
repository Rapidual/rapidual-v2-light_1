-- Restores the 0005 trigger, which copies the old role flags back instead of
-- raising, and the table-level INSERT and UPDATE that default privileges gave
-- anon and authenticated. 0011's block on deletion_pending_at stays.

revoke insert (full_name, phone), update (full_name, phone)
  on table public.profiles from authenticated;

grant insert, update on table public.profiles to anon, authenticated;

revoke update (deletion_pending_at) on table public.profiles from public, anon, authenticated;

create or replace function public.protect_profile_roles()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' or not public.is_admin() then
      if tg_op = 'INSERT' then
        new.is_driver := false;
        new.is_washhq := false;
        new.is_admin := false;
      else
        new.is_driver := old.is_driver;
        new.is_washhq := old.is_washhq;
        new.is_admin := old.is_admin;
      end if;
    end if;
  end if;
  return new;
end;
$$;

comment on function public.protect_profile_roles() is null;
