-- "Become a driver": apply, add photos, and wait for an admin.
--
-- One application per person. The applicant saves it, adds photos, and submits.
-- An admin approves it, sends it back with a note, or declines it. Approving is
-- the only way in the app that an account becomes a driver.
--
-- What is not kept here: license numbers and Social Security numbers. Nothing
-- asks for them. Photos go to a private bucket that only the applicant and
-- admins can read, and they are deleted with the account.
--
-- Applications are closed until this is run in the SQL editor:
--   update public.app_settings set value = 'true' where key = 'driver_applications_open';
-- It is off because the app collects license photos, and rapidual.com/privacy
-- has to say so first.
--
-- Background checks are a stub. background_check starts at not_started, and
-- nothing calls a provider. Until one is connected, an admin confirms that a
-- check was done some other way, and that is recorded as provider "manual".

insert into public.app_settings (key, value) values ('driver_applications_open', 'false') on conflict (key) do nothing;

create table if not exists public.driver_applications (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'needs_changes', 'approved', 'declined')),
  legal_name text check (length(legal_name) between 2 and 120),
  phone text check (phone ~ '^[0-9]{10}$'),
  vehicle_type text check (vehicle_type in ('car', 'suv', 'van', 'truck')),
  vehicle_make text check (length(vehicle_make) between 1 and 40),
  vehicle_model text check (length(vehicle_model) between 1 and 40),
  vehicle_year integer check (vehicle_year between 1990 and 2100),
  vehicle_color text check (length(vehicle_color) between 1 and 30),
  vehicle_plate text check (vehicle_plate ~ '^[A-Z0-9]{2,8}$'),
  license_expires date,
  insurance_expires date,
  background_check text not null default 'not_started' check (background_check in ('not_started', 'pending', 'clear', 'review')),
  background_provider text,
  review_note text check (length(review_note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.driver_applications is
  'One per person. Written only by the functions in 0050. The applicant and admins can read it.';

create table if not exists public.driver_documents (
  user_id uuid not null references public.driver_applications (user_id) on delete cascade,
  kind text not null check (kind in ('profile_photo', 'license_front', 'license_back', 'insurance', 'registration')),
  storage_path text not null,
  added_at timestamptz not null default now(),
  primary key (user_id, kind)
);

-- Who did what, and when. Rows are only ever added.
create table if not exists public.driver_application_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.driver_applications (user_id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  event text not null check (event in ('submitted', 'approved', 'needs_changes', 'declined')),
  note text,
  at timestamptz not null default now()
);

alter table public.driver_applications enable row level security;
alter table public.driver_documents enable row level security;
alter table public.driver_application_events enable row level security;
revoke all on table public.driver_applications, public.driver_documents, public.driver_application_events from public, anon, authenticated;
grant select on table public.driver_applications, public.driver_documents, public.driver_application_events to authenticated;
grant all on table public.driver_applications, public.driver_documents, public.driver_application_events to service_role;
drop policy if exists "applicant or admin reads applications" on public.driver_applications;
create policy "applicant or admin reads applications" on public.driver_applications
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "applicant or admin reads documents" on public.driver_documents;
create policy "applicant or admin reads documents" on public.driver_documents
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "admin reads application history" on public.driver_application_events;
create policy "admin reads application history" on public.driver_application_events
  for select to authenticated using (public.is_admin());

-- ── Photos ─────────────────────────────────────────────────
insert into storage.buckets (id, name, public) values ('driver-documents', 'driver-documents', false)
on conflict (id) do nothing;
-- Photos only, 10 MB each. Older copies of the storage schema don't have these columns.
do $$
begin
  if (select count(*) from information_schema.columns where table_schema = 'storage' and table_name = 'buckets'
      and column_name in ('file_size_limit', 'allowed_mime_types')) = 2 then
    execute $q$update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg', 'image/png'] where id = 'driver-documents'$q$;
  end if;
end $$;

/* The applicant's own folder, and only while the application is theirs to edit. */
create or replace function public.can_edit_driver_application()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.driver_applications a
    where a.user_id = auth.uid() and a.status in ('draft', 'needs_changes')
  );
$$;
drop policy if exists "applicant adds driver documents" on storage.objects;
create policy "applicant adds driver documents" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'driver-documents' and (storage.foldername(name))[1] = auth.uid()::text and public.can_edit_driver_application());
drop policy if exists "applicant or admin reads driver documents" on storage.objects;
create policy "applicant or admin reads driver documents" on storage.objects
  for select to authenticated
  using (bucket_id = 'driver-documents' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ── The applicant ──────────────────────────────────────────
create or replace function public.driver_applications_open()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select s.value = 'true'::jsonb from public.app_settings s where s.key = 'driver_applications_open'), false);
$$;

create or replace function public.save_driver_application(
  p_legal_name text default null, p_phone text default null, p_vehicle_type text default null, p_vehicle_make text default null,
  p_vehicle_model text default null, p_vehicle_year integer default null, p_vehicle_color text default null, p_vehicle_plate text default null,
  p_license_expires date default null, p_insurance_expires date default null
)
returns public.driver_applications
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_applications;
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  if auth.uid() is null then
    raise exception 'Sign in to apply' using errcode = '42501';
  end if;
  select * into v from public.driver_applications where user_id = auth.uid() for update;
  if v.user_id is null and not public.driver_applications_open() then
    raise exception 'We are not taking driver applications yet' using errcode = 'P0001', hint = 'closed';
  end if;
  if v.user_id is not null and v.status not in ('draft', 'needs_changes') then
    raise exception 'This application has already been sent' using errcode = 'P0001', hint = 'locked';
  end if;
  -- Left out keeps what was saved. Every field is checked by the table.
  insert into public.driver_applications as a (
    user_id, legal_name, phone, vehicle_type, vehicle_make, vehicle_model, vehicle_year, vehicle_color, vehicle_plate, license_expires, insurance_expires
  ) values (
    auth.uid(), nullif(btrim(p_legal_name), ''), nullif(v_phone, ''), p_vehicle_type, nullif(btrim(p_vehicle_make), ''),
    nullif(btrim(p_vehicle_model), ''), p_vehicle_year, nullif(btrim(p_vehicle_color), ''),
    nullif(upper(regexp_replace(coalesce(p_vehicle_plate, ''), '[^A-Za-z0-9]', '', 'g')), ''), p_license_expires, p_insurance_expires
  )
  on conflict (user_id) do update set
    legal_name = coalesce(excluded.legal_name, a.legal_name),
    phone = coalesce(excluded.phone, a.phone),
    vehicle_type = coalesce(excluded.vehicle_type, a.vehicle_type),
    vehicle_make = coalesce(excluded.vehicle_make, a.vehicle_make),
    vehicle_model = coalesce(excluded.vehicle_model, a.vehicle_model),
    vehicle_year = coalesce(excluded.vehicle_year, a.vehicle_year),
    vehicle_color = coalesce(excluded.vehicle_color, a.vehicle_color),
    vehicle_plate = coalesce(excluded.vehicle_plate, a.vehicle_plate),
    license_expires = coalesce(excluded.license_expires, a.license_expires),
    insurance_expires = coalesce(excluded.insurance_expires, a.insurance_expires),
    updated_at = now()
  returning * into v;
  return v;
end;
$$;

create or replace function public.add_driver_document(p_kind text, p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.can_edit_driver_application() then
    raise exception 'This application can''t be changed right now' using errcode = '42501';
  end if;
  if p_path is null or p_path not like auth.uid()::text || '/%' or position('..' in p_path) > 0
     or not exists (select 1 from storage.objects o where o.bucket_id = 'driver-documents' and o.name = p_path) then
    raise exception 'That photo was not uploaded' using errcode = '22023';
  end if;
  insert into public.driver_documents (user_id, kind, storage_path) values (auth.uid(), p_kind, p_path)
  on conflict (user_id, kind) do update set storage_path = excluded.storage_path, added_at = now();
end;
$$;

/* What is still missing, in the order the app asks for it. Empty means ready to send. */
create or replace function public.driver_application_missing(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(m.item order by m.n), '{}')
  from public.driver_applications a,
  lateral (values
    (1, 'legal_name', a.legal_name is null), (2, 'phone', a.phone is null),
    (3, 'vehicle', a.vehicle_type is null or a.vehicle_make is null or a.vehicle_model is null or a.vehicle_year is null or a.vehicle_color is null),
    (4, 'vehicle_plate', a.vehicle_plate is null),
    (5, 'license_expires', a.license_expires is null or a.license_expires <= current_date),
    (6, 'insurance_expires', a.insurance_expires is null or a.insurance_expires <= current_date),
    (7, 'profile_photo', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'profile_photo')),
    (8, 'license_front', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'license_front')),
    (9, 'license_back', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'license_back')),
    (10, 'insurance', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'insurance')),
    (11, 'registration', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'registration'))
  ) m(n, item, missing)
  where a.user_id = p_user and m.missing and (p_user = auth.uid() or public.is_admin());
$$;

create or replace function public.submit_driver_application()
returns public.driver_applications
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_applications;
  v_missing text[];
begin
  select * into v from public.driver_applications where user_id = auth.uid() for update;
  if v.user_id is null then
    raise exception 'Start an application first' using errcode = '22023';
  end if;
  -- Sending twice is one application.
  if v.status = 'submitted' then
    return v;
  end if;
  if v.status not in ('draft', 'needs_changes') then
    raise exception 'This application has already been decided' using errcode = 'P0001', hint = 'locked';
  end if;
  v_missing := public.driver_application_missing(auth.uid());
  if cardinality(v_missing) > 0 then
    raise exception 'Some answers are missing' using errcode = '22023', hint = array_to_string(v_missing, ',');
  end if;
  update public.driver_applications
  set status = 'submitted', submitted_at = now(), review_note = null, updated_at = now()
  where user_id = auth.uid() returning * into v;
  insert into public.driver_application_events (user_id, actor_id, event) values (auth.uid(), auth.uid(), 'submitted');
  return v;
end;
$$;

-- ── The admin ──────────────────────────────────────────────
-- 0037 stops the app from changing a job, and it still does. The one exception:
-- review_driver_application writes a row here for the person it approved, and the
-- guard accepts is_driver turning on for that person in that same transaction.
-- The app can't read or write this table.
create table if not exists private.driver_grants (
  user_id uuid primary key references auth.users (id) on delete cascade,
  txid bigint not null
);
revoke all on table private.driver_grants from public, anon, authenticated;

create or replace function public.protect_profile_roles()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_granted boolean := false;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.is_driver is distinct from false
         or new.is_washhq is distinct from false
         or new.is_admin is distinct from false then
        raise exception 'You cannot change is_driver, is_washhq, or is_admin'
          using errcode = '42501';
      end if;
      return new;
    end if;
    if new.is_driver and not old.is_driver and current_user not in ('authenticated', 'anon') then
      select exists (select 1 from private.driver_grants g where g.user_id = new.id and g.txid = txid_current()) into v_granted;
    end if;
    if (new.is_driver is distinct from old.is_driver and not v_granted)
       or new.is_washhq is distinct from old.is_washhq
       or new.is_admin is distinct from old.is_admin then
      raise exception 'You cannot change is_driver, is_washhq, or is_admin'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.review_driver_application(
  p_user uuid, p_decision text, p_note text default null, p_background_checked boolean default false
)
returns public.driver_applications
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_applications;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_event bigint;
  v_title text;
  v_body text;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can review an application' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'needs_changes', 'declined') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
  if p_user = auth.uid() then
    raise exception 'Someone else has to review your application' using errcode = '42501';
  end if;
  select * into v from public.driver_applications where user_id = p_user for update;
  if v.user_id is null then
    raise exception 'That application is gone' using errcode = '22023';
  end if;
  -- Two admins, or a double tap: the same answer twice is one decision.
  if v.status = p_decision then
    return v;
  end if;
  if v.status <> 'submitted' then
    raise exception 'This application has already been decided' using errcode = 'P0001', hint = v.status;
  end if;
  if p_decision <> 'approved' and v_note is null then
    raise exception 'Tell them why' using errcode = '22023';
  end if;
  if p_decision = 'approved' then
    if cardinality(public.driver_application_missing(p_user)) > 0 then
      raise exception 'Something on this application is missing or has expired' using errcode = '22023';
    end if;
    if v.background_check <> 'clear' and not coalesce(p_background_checked, false) then
      raise exception 'Confirm the background check first' using errcode = '22023';
    end if;
  end if;

  update public.driver_applications a set
    status = p_decision, review_note = v_note, reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now(),
    background_provider = case when p_decision = 'approved' and a.background_check <> 'clear' then 'manual' else a.background_provider end,
    background_check = case when p_decision = 'approved' then 'clear' else a.background_check end
  where a.user_id = p_user returning * into v;
  insert into public.driver_application_events (user_id, actor_id, event, note) values (p_user, auth.uid(), p_decision, v_note)
  returning id into v_event;
  if p_decision = 'approved' then
    insert into private.driver_grants (user_id, txid) values (p_user, txid_current())
    on conflict (user_id) do update set txid = excluded.txid;
    update public.profiles set is_driver = true where id = p_user;
    delete from private.driver_grants where user_id = p_user;
  end if;

  -- The inbox has it right away. The push joins the outbox, which sends it in the next minute and tries again if that fails.
  v_title := case p_decision
    when 'approved' then 'You''re approved to drive'
    when 'needs_changes' then 'Your driver application needs a change'
    else 'About your driver application' end;
  v_body := case p_decision when 'approved' then 'Open Account and tap Drive to start.' else v_note end;
  insert into public.notifications (user_id, title, body, icon, url, dedupe_key)
  values (p_user, v_title, v_body, 'car', '/become-a-driver', 'driver-application-' || v_event);
  insert into public.push_dispatches (dedupe_key, user_id, title, body, icon, url, inbox_at, attempt_count, next_attempt_at)
  values ('driver-application-' || v_event, p_user, v_title, v_body, 'car', '/become-a-driver', now(), 1, now());
  return v;
end;
$$;

revoke all on function public.can_edit_driver_application() from public, anon;
revoke all on function public.driver_applications_open() from public, anon;
revoke all on function public.save_driver_application(text, text, text, text, text, integer, text, text, date, date) from public, anon;
revoke all on function public.add_driver_document(text, text) from public, anon;
revoke all on function public.driver_application_missing(uuid) from public, anon;
revoke all on function public.submit_driver_application() from public, anon;
revoke all on function public.review_driver_application(uuid, text, text, boolean) from public, anon;
grant execute on function public.can_edit_driver_application() to authenticated, service_role;
grant execute on function public.driver_applications_open() to authenticated, service_role;
grant execute on function public.save_driver_application(text, text, text, text, text, integer, text, text, date, date) to authenticated, service_role;
grant execute on function public.add_driver_document(text, text) to authenticated, service_role;
grant execute on function public.driver_application_missing(uuid) to authenticated, service_role;
grant execute on function public.submit_driver_application() to authenticated, service_role;
grant execute on function public.review_driver_application(uuid, text, text, boolean) to authenticated, service_role;
