-- Rollback for 0065. Applying goes back to how 0053 had it, and order alerts to 0064's.
drop trigger if exists partner_members_left on public.partner_members;
drop trigger if exists stores_tell on public.stores;
drop trigger if exists partners_tell on public.partners;
drop function if exists private.pause_empty_partner();
drop function if exists private.tell_store_reviewed();
drop function if exists private.tell_partner_reviewed();
drop function if exists public.set_store_closed(uuid, date, boolean);
create or replace function public.apply_as_partner(p_name text, p_contact text, p_phone text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to apply' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('apply_as_partner:' || auth.uid()::text, 0));
  -- Sending twice is one application.
  select m.partner_id into v_id from public.partner_members m where m.user_id = auth.uid();
  if v_id is not null then
    return v_id;
  end if;
  insert into public.partners (name, contact_name, phone)
  values (btrim(p_name), btrim(p_contact), right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10)) returning id into v_id;
  insert into public.partner_members (partner_id, user_id) values (v_id, auth.uid());
  return v_id;
end;
$$;
create or replace function private.tell_store(p_order uuid, p_store uuid, p_title text, p_body text, p_key text)
returns void
language sql
security definer
set search_path = public
as $$
  select private.tell(m.user_id, p_title, p_body, '/notifications', p_key || '-' || p_order || '-' || p_store || '-' || m.user_id)
  from public.stores s join public.partner_members m on m.partner_id = s.partner_id where s.id = p_store;
$$;
drop function if exists public.partner_applications_open();
delete from public.app_settings where key = 'partner_applications_open';
