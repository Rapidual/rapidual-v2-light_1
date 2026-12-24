-- What the store's side of the app needs: applying, days off, and hearing back.
--
-- Applying is off until this is run in the SQL editor. The stores you invite can
-- apply, and shoppers still see nothing until "marketplace_open" is on:
--   update public.app_settings set value = 'true' where key = 'partner_applications_open';

insert into public.app_settings (key, value) values ('partner_applications_open', 'false') on conflict (key) do nothing;

create or replace function public.partner_applications_open()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select coalesce((select s.value = 'true'::jsonb from public.app_settings s where s.key = 'partner_applications_open'), false) $$;

/* The same as in 0053, and closed until the switch is on. Someone who already applied still gets their own back. */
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
  if not public.partner_applications_open() then
    raise exception 'We aren''t taking new stores yet' using errcode = 'P0001', hint = 'closed';
  end if;
  insert into public.partners (name, contact_name, phone)
  values (btrim(p_name), btrim(p_contact), right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10)) returning id into v_id;
  insert into public.partner_members (partner_id, user_id) values (v_id, auth.uid());
  perform private.tell(p.id, 'A store wants to sell with you', btrim(p_name) || ' just applied.', '/stores', 'partner-applied-' || v_id || '-' || p.id) from public.profiles p where p.is_admin;
  return v_id;
end;
$$;

/* Orders open where the store answers them. */
create or replace function private.tell_store(p_order uuid, p_store uuid, p_title text, p_body text, p_key text)
returns void
language sql
security definer
set search_path = public
as $$
  select private.tell(m.user_id, p_title, p_body, '/store-orders', p_key || '-' || p_order || '-' || p_store || '-' || m.user_id)
  from public.stores s join public.partner_members m on m.partner_id = s.partner_id where s.id = p_store;
$$;

/* A day off, or taking it back. Up to a year ahead. */
create or replace function public.set_store_closed(p_store uuid, p_day date, p_closed boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.runs_store(p_store) then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  if p_day is null or p_closed is null or p_day not between (now() at time zone 'America/Los_Angeles')::date and (now() at time zone 'America/Los_Angeles')::date + 366 then
    raise exception 'Pick a day in the next year' using errcode = '22023';
  end if;
  if p_closed then
    insert into public.store_closed_days (store_id, day) values (p_store, p_day) on conflict do nothing;
  else
    delete from public.store_closed_days where store_id = p_store and day = p_day;
  end if;
end;
$$;

/* What a review decided. */
create or replace function private.tell_partner_reviewed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text := case new.status when 'approved' then 'You''re approved' when 'paused' then 'Your account is paused' when 'declined' then 'About your application' end;
begin
  perform private.tell(m.user_id, v_title, case when new.status = 'approved' then 'Send us your store when it''s ready.' else new.review_note end, '/my-store',
    'partner-' || new.status || '-' || new.id || '-' || extract(epoch from now())::bigint || '-' || m.user_id)
  from public.partner_members m where m.partner_id = new.id;
  return null;
end;
$$;
drop trigger if exists partners_tell on public.partners;
create trigger partners_tell after update of status on public.partners for each row
  when (new.status is distinct from old.status and new.status in ('approved', 'paused', 'declined')) execute function private.tell_partner_reviewed();
create or replace function private.tell_store_reviewed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.tell(m.user_id, new.name || case new.status when 'live' then ' is approved' when 'returned' then ' needs a change' else ' is paused' end,
    case when new.status = 'live' then 'Shoppers can find it when the shop is open.' else new.review_note end, '/my-store',
    'store-' || new.status || '-' || new.id || '-' || extract(epoch from now())::bigint || '-' || m.user_id)
  from public.partner_members m where m.partner_id = new.partner_id;
  return null;
end;
$$;
drop trigger if exists stores_tell on public.stores;
create trigger stores_tell after update of status on public.stores for each row
  when (new.status is distinct from old.status and new.status in ('live', 'returned', 'paused')) execute function private.tell_store_reviewed();

/* A partner whose last person leaves has nobody to answer an order, so its stores come down. */
create or replace function private.pause_empty_partner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.partners p set status = 'paused', review_note = 'Nobody is on this account anymore.'
  where p.id = old.partner_id and p.status = 'approved' and not exists (select 1 from public.partner_members m where m.partner_id = p.id);
  return null;
end;
$$;
drop trigger if exists partner_members_left on public.partner_members;
create trigger partner_members_left after delete on public.partner_members for each row execute function private.pause_empty_partner();

do $$
declare
  f text;
begin
  foreach f in array array['private.tell_partner_reviewed()', 'private.tell_store_reviewed()', 'private.pause_empty_partner()', 'public.partner_applications_open()', 'public.set_store_closed(uuid, date, boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;
grant execute on function public.partner_applications_open() to authenticated, service_role;
grant execute on function public.set_store_closed(uuid, date, boolean) to authenticated;
