-- A big store's name shows in the app only once Thomas has approved it. Nobody is, until he says so.
-- Admin, Stores has a switch for each one. The app knows the names and sites, and this knows which are allowed.

insert into public.app_settings (key, value) values ('big_stores', '[]') on conflict (key) do nothing;

/* The approved ones, by the short id the app uses. */
create or replace function public.big_stores()
returns text[] language sql stable security definer set search_path = public
as $$ select coalesce(array(select jsonb_array_elements_text(s.value) from public.app_settings s where s.key = 'big_stores' and jsonb_typeof(s.value) = 'array'), '{}') $$;

create or replace function public.set_big_store(p_store text, p_approved boolean)
returns text[] language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_store is null or p_store !~ '^[a-z]{2,30}$' or p_approved is null then raise exception 'Pick a store.' using errcode = '22023', hint = 'said'; end if;
  insert into public.app_settings (key, value) values ('big_stores', '[]') on conflict (key) do nothing;
  update public.app_settings s set value = case when p_approved then (case when s.value ? p_store then s.value else s.value || to_jsonb(p_store) end) else s.value - p_store end where s.key = 'big_stores';
  return public.big_stores();
end;
$$;

revoke all on function public.big_stores(), public.set_big_store(text, boolean) from public, anon;
grant execute on function public.big_stores(), public.set_big_store(text, boolean) to authenticated, service_role;
