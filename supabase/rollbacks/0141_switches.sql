-- Undoes 0141. Switches stay how they are. The list of who changed what goes, so save private.switch_log first if you want it.
create or replace function private.switch_on(p_key text, p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((select coalesce((s.value -> 'enabled')::boolean, false) or coalesce(s.value -> 'testers' ? p_user::text, false) from public.app_settings s where s.key = p_key), false) $$;
drop function if exists public.measuring_miles();
drop function if exists public.set_switch(text, text);
drop function if exists public.switch_board();
drop function if exists private.switch_row(text, uuid);
drop function if exists private.switch_missing(text);
drop function if exists private.switch_list();
drop table if exists private.switch_log;
