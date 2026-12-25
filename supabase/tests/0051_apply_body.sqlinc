-- Driver checks: a real background and driving record check, private photos, and dates that stay current.
--
-- 1. The "I did the check myself" box is gone. An application can be approved only
--    when a provider (Checkr) says the check is clear, and Rapidual's server read
--    that from the provider itself.
-- 2. Rapidual keeps the check's status and the provider's own ids. It never keeps
--    the report, a record, a Social Security number, or a license number.
-- 3. Only admins can open driver photos. Not even the applicant can read them back.
-- 4. A driver is reminded 30 days and 7 days before a license or insurance ends, and on
--    the last day, sends the new one from the app, and an admin approves it. A driver whose
--    license or insurance has ended can't go online.
--
-- Checks are off until this is run in the SQL editor. While off, nobody can be approved:
--   update public.app_settings set value = '"live"' where key = 'driver_background_checks';
-- "test" uses the provider's test server. A test result can't approve anyone in "live".

insert into public.app_settings (key, value) values ('driver_background_checks', '"off"') on conflict (key) do nothing;

create or replace function private.pacific_today()
returns date
language sql
stable
as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
revoke all on function private.pacific_today() from public, anon, authenticated;

-- ── Status ─────────────────────────────────────────────────
alter table public.driver_applications drop constraint if exists driver_applications_background_check_check;
alter table public.driver_applications drop constraint if exists driver_applications_background_check_check;
alter table public.driver_applications add constraint driver_applications_background_check_check check (background_check in (
  'not_started',
  'invited',       -- the applicant has a link and hasn't finished the provider's form
  'pending',       -- the provider is working on it
  'suspended',     -- the provider needs something from the applicant
  'clear',         -- the only one that can be approved
  'review',        -- something for a person to look at, or the applicant disputes it. Decided on the provider's site.
  'name_mismatch', -- the person checked isn't the name on the application
  'incomplete',    -- finished, but a part is missing, such as the driving record
  'not_cleared',   -- turned down on the provider's site, after the notices the law requires
  'canceled'       -- expired or canceled. It can be started again.
));
alter table public.driver_applications add column if not exists background_checked_at timestamptz;
comment on column public.driver_applications.background_check is
  'Written only by set_driver_check_status, from what the provider''s server says. The report itself is never stored.';

alter table public.driver_application_events drop constraint if exists driver_application_events_event_check;
alter table public.driver_application_events drop constraint if exists driver_application_events_event_check;
alter table public.driver_application_events add constraint driver_application_events_event_check
  check (event in ('submitted', 'approved', 'needs_changes', 'declined', 'check_started', 'check_result', 'renewal_sent', 'renewal_approved', 'renewal_returned'));

-- The provider's ids, so a result can be matched to a person. The app can't read this.
create table if not exists private.driver_checks (
  user_id uuid primary key references public.driver_applications (user_id) on delete cascade,
  provider text not null check (provider in ('checkr', 'checkr-test')),
  candidate_id text check (candidate_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  invitation_id text check (invitation_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  report_id text check (report_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  report_created_at timestamptz,
  -- When we last asked the provider. An older answer that arrives late is ignored.
  read_at timestamptz,
  claimed_at timestamptz not null default now(),
  started_by uuid references auth.users (id) on delete set null
);
create unique index if not exists driver_checks_candidate on private.driver_checks (provider, candidate_id);
revoke all on table private.driver_checks from public, anon, authenticated;

create or replace function private.driver_checks_mode()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when s.value #>> '{}' in ('test', 'live') then s.value #>> '{}' else 'off' end
  from (select (select value from public.app_settings where key = 'driver_background_checks') as value) s;
$$;
revoke all on function private.driver_checks_mode() from public, anon, authenticated;

/* off, test, or live. Null for anyone who isn't an admin. */
create or replace function public.driver_checks_mode()
returns text
language sql
stable
security definer
set search_path = public
as $$ select case when public.is_admin() then private.driver_checks_mode() end $$;

/* The inbox has it right away. The push joins the outbox. True the first time for each key. */
create or replace function private.tell(p_user uuid, p_title text, p_body text, p_url text, p_key text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.push_dispatches (dedupe_key, user_id, title, body, icon, url, inbox_at, attempt_count, next_attempt_at)
  values (p_key, p_user, p_title, p_body, 'car', p_url, now(), 1, now())
  on conflict (dedupe_key) do nothing;
  if not found then
    return false;
  end if;
  insert into public.notifications (user_id, title, body, icon, url, dedupe_key) values (p_user, p_title, p_body, 'car', p_url, p_key);
  return true;
end;
$$;
revoke all on function private.tell(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function private.tell_admins(p_title text, p_body text, p_key text)
returns void
language sql
security definer
set search_path = public
as $$
  select private.tell(p.id, p_title, p_body, '/approvals', p_key || '-' || p.id) from public.profiles p where p.is_admin;
$$;
revoke all on function private.tell_admins(text, text, text) from public, anon, authenticated;

-- ── Starting a check (service role, from the driver-check function) ──
/* Takes the turn to start one, so a double tap is one check. The turn runs out in two minutes. */
create or replace function public.claim_driver_check(p_user uuid, p_admin uuid, p_provider text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_applications;
  v_check private.driver_checks;
  v_mode text := private.driver_checks_mode();
begin
  if not exists (select 1 from public.profiles p where p.id = p_admin and p.is_admin) or p_user = p_admin then
    raise exception 'Another admin has to start this check' using errcode = '42501', hint = 'forbidden';
  end if;
  if v_mode = 'off' then
    raise exception 'Background checks are off' using errcode = 'P0001', hint = 'off';
  end if;
  if p_provider is distinct from (case v_mode when 'live' then 'checkr' else 'checkr-test' end) then
    raise exception 'The provider key does not match the setting' using errcode = 'P0001', hint = 'wrong_mode';
  end if;
  select * into v from public.driver_applications where user_id = p_user for update;
  if v.user_id is null or v.status <> 'submitted' then
    raise exception 'This application is not waiting for review' using errcode = 'P0001', hint = 'not_waiting';
  end if;
  if cardinality(private.driver_application_missing(p_user)) > 0 then
    raise exception 'Something on this application is missing or has expired' using errcode = 'P0001', hint = 'missing';
  end if;
  select * into v_check from private.driver_checks where user_id = p_user;
  -- A test check doesn't stand in for a live one, so changing modes starts over.
  if v.background_check not in ('not_started', 'canceled') and v_check.provider = p_provider then
    raise exception 'This check has already started' using errcode = 'P0001', hint = 'started';
  end if;
  if v_check.user_id is not null and v_check.invitation_id is null and v_check.claimed_at > now() - interval '2 minutes' then
    raise exception 'This check is already starting' using errcode = 'P0001', hint = 'busy';
  end if;
  insert into private.driver_checks as c (user_id, provider, started_by) values (p_user, p_provider, p_admin)
  on conflict (user_id) do update set
    provider = excluded.provider, started_by = excluded.started_by, claimed_at = now(),
    candidate_id = case when c.provider = excluded.provider then c.candidate_id end,
    invitation_id = null, report_id = null, report_created_at = null, read_at = null
  returning * into v_check;
  update public.driver_applications set background_check = 'not_started', background_provider = null, background_checked_at = null, updated_at = now() where user_id = p_user;
  return jsonb_build_object('candidate_id', v_check.candidate_id);
end;
$$;

/* Saves each id as soon as the provider gives it, so a retry carries on from there. */
create or replace function public.save_driver_check(p_user uuid, p_candidate text, p_invitation text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_check private.driver_checks;
  v_event bigint;
begin
  update private.driver_checks set candidate_id = p_candidate, invitation_id = coalesce(p_invitation, invitation_id)
  where user_id = p_user returning * into v_check;
  if v_check.user_id is null then
    raise exception 'No check was started' using errcode = '22023';
  end if;
  if p_invitation is null then
    return;
  end if;
  update public.driver_applications set background_check = 'invited', background_provider = v_check.provider, updated_at = now()
  where user_id = p_user and background_check = 'not_started';
  if not found then
    return;
  end if;
  insert into public.driver_application_events (user_id, actor_id, event) values (p_user, v_check.started_by, 'check_started') returning id into v_event;
  perform private.tell(p_user, 'One more step to drive', 'Finish your background check with Checkr. It takes about 5 minutes.', '/become-a-driver', 'driver-check-' || v_event);
end;
$$;

/* Whose check this is, and the name they applied with. */
create or replace function public.find_driver_check(p_provider text, p_candidate text default null, p_user uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('user_id', c.user_id, 'candidate_id', c.candidate_id, 'invitation_id', c.invitation_id, 'report_id', c.report_id,
    'legal_name', a.legal_name, 'status', a.background_check)
  from private.driver_checks c join public.driver_applications a using (user_id)
  where c.provider = p_provider and (c.candidate_id = p_candidate or c.user_id = p_user);
$$;

/* The status we just read from the provider. An older read or an older report changes nothing. */
create or replace function public.set_driver_check_status(
  p_user uuid, p_status text, p_read_at timestamptz, p_report text default null, p_report_created_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_check private.driver_checks;
  v public.driver_applications;
  v_event bigint;
begin
  select * into v from public.driver_applications where user_id = p_user for update;
  select * into v_check from private.driver_checks where user_id = p_user for update;
  if v_check.user_id is null or v.user_id is null then
    return false;
  end if;
  if v_check.read_at is not null and p_read_at <= v_check.read_at then
    return false;
  end if;
  if p_report is null and v_check.report_id is not null then
    return false; -- An invitation says nothing once there is a report.
  end if;
  if p_report is distinct from v_check.report_id and v_check.report_created_at is not null and p_report_created_at <= v_check.report_created_at then
    return false;
  end if;
  update private.driver_checks set read_at = p_read_at, report_id = coalesce(p_report, report_id), report_created_at = coalesce(p_report_created_at, report_created_at)
  where user_id = p_user;
  if v.background_check = p_status then
    return false;
  end if;
  update public.driver_applications set background_check = p_status, background_provider = v_check.provider, background_checked_at = now(), updated_at = now()
  where user_id = p_user;
  insert into public.driver_application_events (user_id, event, note) values (p_user, 'check_result', p_status) returning id into v_event;
  if p_status = 'suspended' then
    perform private.tell(p_user, 'Checkr needs something from you', 'Open your email from Checkr to keep your background check moving.', '/become-a-driver', 'driver-check-' || v_event);
  elsif p_status = 'canceled' and v.status = 'submitted' then
    perform private.tell_admins('A background check stopped', coalesce(v.legal_name, 'An applicant') || '''s check expired or was canceled. You can start it again.', 'driver-check-' || v_event);
  elsif p_status in ('clear', 'review', 'name_mismatch', 'incomplete', 'not_cleared') then
    -- What it found stays out of the notification.
    perform private.tell_admins('A background check is back', 'Open ' || coalesce(v.legal_name, 'the applicant') || '''s application to see what''s next.', 'driver-check-' || v_event);
  end if;
  return true;
end;
$$;

/* A new name on the application isn't the name that was checked. The next read from the provider compares them again. */
create or replace function private.recheck_driver_name()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.legal_name is distinct from old.legal_name and new.background_check = old.background_check
     and new.background_check in ('clear', 'review', 'incomplete') then
    new.background_check := 'name_mismatch';
  end if;
  return new;
end;
$$;
revoke all on function private.recheck_driver_name() from public, anon, authenticated;
drop trigger if exists driver_applications_recheck_name on public.driver_applications;
create trigger driver_applications_recheck_name before update of legal_name on public.driver_applications
  for each row execute function private.recheck_driver_name();

-- ── What is missing, on Pacific time ───────────────────────
create or replace function private.driver_application_missing(p_user uuid)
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
    (5, 'license_expires', a.license_expires is null or a.license_expires <= private.pacific_today()),
    (6, 'insurance_expires', a.insurance_expires is null or a.insurance_expires <= private.pacific_today()),
    (7, 'profile_photo', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'profile_photo')),
    (8, 'license_front', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'license_front')),
    (9, 'license_back', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'license_back')),
    (10, 'insurance', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'insurance')),
    (11, 'registration', not exists (select 1 from public.driver_documents d where d.user_id = a.user_id and d.kind = 'registration'))
  ) m(n, item, missing)
  where a.user_id = p_user and m.missing;
$$;
revoke all on function private.driver_application_missing(uuid) from public, anon, authenticated;

create or replace function public.driver_application_missing(p_user uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case when p_user = auth.uid() or public.is_admin() then private.driver_application_missing(p_user) else '{}'::text[] end;
$$;

-- ── The decision ───────────────────────────────────────────
drop function if exists public.review_driver_application(uuid, text, text, boolean);
create or replace function public.review_driver_application(p_user uuid, p_decision text, p_note text default null)
returns public.driver_applications
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_applications;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_mode text := private.driver_checks_mode();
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
  if p_decision = 'declined' and v.background_check = 'review' then
    raise exception 'Finish this one in Checkr first. It sends the notices the law requires.' using errcode = '22023';
  end if;
  if p_decision = 'approved' then
    if cardinality(private.driver_application_missing(p_user)) > 0 then
      raise exception 'Something on this application is missing or has expired' using errcode = '22023';
    end if;
    if v_mode = 'off' then
      raise exception 'Background checks are off, so nobody can be approved yet' using errcode = '22023';
    end if;
    if v.background_check <> 'clear' or v.background_provider is distinct from (case v_mode when 'live' then 'checkr' else 'checkr-test' end) then
      raise exception 'The background check has to come back clear first' using errcode = '22023';
    end if;
  end if;

  update public.driver_applications a set
    status = p_decision, review_note = v_note, reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
  where a.user_id = p_user returning * into v;
  insert into public.driver_application_events (user_id, actor_id, event, note) values (p_user, auth.uid(), p_decision, v_note)
  returning id into v_event;
  if p_decision = 'approved' then
    insert into private.driver_grants (user_id, txid) values (p_user, txid_current())
    on conflict (user_id) do update set txid = excluded.txid;
    update public.profiles set is_driver = true where id = p_user;
    delete from private.driver_grants where user_id = p_user;
  end if;

  v_title := case p_decision
    when 'approved' then 'You''re approved to drive'
    when 'needs_changes' then 'Your driver application needs a change'
    else 'About your driver application' end;
  v_body := case p_decision when 'approved' then 'Open Account and tap Drive to start.' else v_note end;
  perform private.tell(p_user, v_title, v_body, '/become-a-driver', 'driver-application-' || v_event);
  return v;
end;
$$;

-- ── Photos: only admins open them ──────────────────────────
drop policy if exists "applicant or admin reads driver documents" on storage.objects;
drop policy if exists "admin reads driver documents" on storage.objects;
create policy "admin reads driver documents" on storage.objects
  for select to authenticated
  using (bucket_id = 'driver-documents' and public.is_admin());

/* The applicant while it's theirs to edit, and an approved driver sending a new license or insurance. */
create or replace function public.can_add_driver_photo()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.driver_applications a
    where a.user_id = auth.uid() and a.status in ('draft', 'needs_changes', 'approved')
  );
$$;
drop policy if exists "applicant adds driver documents" on storage.objects;
drop policy if exists "applicant adds driver documents" on storage.objects;
create policy "applicant adds driver documents" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'driver-documents' and (storage.foldername(name))[1] = auth.uid()::text and public.can_add_driver_photo());

-- ── A new license or insurance, after approval ─────────────
create table if not exists public.driver_renewals (
  user_id uuid not null references public.driver_applications (user_id) on delete cascade,
  kind text not null check (kind in ('license', 'insurance')),
  expires date not null,
  -- Front then back for a license. One photo for insurance.
  photos text[] not null check (cardinality(photos) = case kind when 'license' then 2 else 1 end),
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'returned')),
  review_note text check (length(review_note) <= 500),
  sent_at timestamptz not null default now(),
  reviewed_at timestamptz,
  primary key (user_id, kind)
);
comment on table public.driver_renewals is 'The latest one of each kind. Written only by the functions in 0051.';
alter table public.driver_renewals enable row level security;
revoke all on table public.driver_renewals from public, anon, authenticated;
grant select on table public.driver_renewals to authenticated;
grant all on table public.driver_renewals to service_role;
drop policy if exists "driver or admin reads renewals" on public.driver_renewals;
create policy "driver or admin reads renewals" on public.driver_renewals
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

create or replace function public.send_driver_renewal(p_kind text, p_expires date, p_photos text[])
returns public.driver_renewals
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_applications;
  v_row public.driver_renewals;
  v_event bigint;
begin
  select * into v from public.driver_applications where user_id = auth.uid() for update;
  if v.user_id is null or v.status <> 'approved' then
    raise exception 'Only an approved driver can send this' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('license', 'insurance') then
    raise exception 'Unknown document' using errcode = '22023';
  end if;
  if p_expires is null or p_expires <= private.pacific_today() then
    raise exception 'That date has passed' using errcode = '22023', hint = 'expired';
  end if;
  if cardinality(p_photos) is distinct from (case p_kind when 'license' then 2 else 1 end) or exists (
    select 1 from unnest(p_photos) as p(path)
    where p.path is null or p.path not like auth.uid()::text || '/%' or position('..' in p.path) > 0
       or not exists (select 1 from storage.objects o where o.bucket_id = 'driver-documents' and o.name = p.path)
  ) then
    raise exception 'A photo is missing' using errcode = '22023', hint = 'photos';
  end if;
  insert into public.driver_renewals as r (user_id, kind, expires, photos) values (auth.uid(), p_kind, p_expires, p_photos)
  on conflict (user_id, kind) do update set
    expires = excluded.expires, photos = excluded.photos, status = 'submitted', review_note = null, sent_at = now(), reviewed_at = null
  returning * into v_row;
  insert into public.driver_application_events (user_id, actor_id, event, note) values (auth.uid(), auth.uid(), 'renewal_sent', p_kind) returning id into v_event;
  perform private.tell_admins('A driver sent a new ' || p_kind, coalesce(v.legal_name, 'A driver') || ' is waiting for you to check it.', 'driver-renewal-' || v_event);
  return v_row;
end;
$$;

/* p_sent_at is the one the admin looked at. If the driver sent another since, this answer isn't about it. */
create or replace function public.review_driver_renewal(p_user uuid, p_kind text, p_sent_at timestamptz, p_approve boolean, p_note text default null)
returns public.driver_renewals
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_renewals;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_event bigint;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can review this' using errcode = '42501';
  end if;
  if p_user = auth.uid() then
    raise exception 'Someone else has to review yours' using errcode = '42501';
  end if;
  perform 1 from public.driver_applications where user_id = p_user for update;
  select * into v from public.driver_renewals where user_id = p_user and kind = p_kind for update;
  if v.user_id is null or v.sent_at is distinct from p_sent_at then
    raise exception 'The driver sent a newer one. Refresh to see it.' using errcode = 'P0001', hint = 'stale';
  end if;
  if v.status <> 'submitted' then
    if v.status = (case when p_approve then 'approved' else 'returned' end) then
      return v;
    end if;
    raise exception 'This has already been decided' using errcode = 'P0001', hint = v.status;
  end if;
  if p_approve and v.expires <= private.pacific_today() then
    raise exception 'This one has expired' using errcode = '22023';
  end if;
  if not coalesce(p_approve, false) and v_note is null then
    raise exception 'Tell them why' using errcode = '22023';
  end if;
  update public.driver_renewals set status = case when p_approve then 'approved' else 'returned' end, review_note = v_note, reviewed_at = now()
  where user_id = p_user and kind = p_kind returning * into v;
  if p_approve then
    update public.driver_applications set
      license_expires = case p_kind when 'license' then v.expires else license_expires end,
      insurance_expires = case p_kind when 'insurance' then v.expires else insurance_expires end,
      updated_at = now()
    where user_id = p_user;
    insert into public.driver_documents (user_id, kind, storage_path)
    select p_user, d.kind, d.path
    from unnest(case p_kind when 'license' then array['license_front', 'license_back'] else array['insurance'] end, v.photos) as d(kind, path)
    on conflict (user_id, kind) do update set storage_path = excluded.storage_path, added_at = now();
  end if;
  insert into public.driver_application_events (user_id, actor_id, event, note)
  values (p_user, auth.uid(), case when p_approve then 'renewal_approved' else 'renewal_returned' end, coalesce(v_note, p_kind)) returning id into v_event;
  perform private.tell(p_user,
    case when p_approve then 'Your new ' || p_kind || ' is approved' else 'Your new ' || p_kind || ' needs another look' end,
    case when p_approve then 'You''re all set.' else v_note end, '/become-a-driver', 'driver-renewal-' || v_event);
  return v;
end;
$$;

-- ── Reminders, and going online ────────────────────────────
/* Once each at 30 days, 7 days, the last day, and the day after. Nothing while a new one waits for an admin. */
create or replace function public.remind_driver_documents()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_sent integer := 0;
begin
  for r in
    select a.user_id, d.kind, d.expires, d.expires - private.pacific_today() as days
    from public.driver_applications a
    join public.profiles p on p.id = a.user_id and p.is_driver
    cross join lateral (values ('license', a.license_expires), ('insurance', a.insurance_expires)) as d(kind, expires)
    where a.status = 'approved' and d.expires is not null and d.expires - private.pacific_today() <= 30
      and not exists (select 1 from public.driver_renewals n where n.user_id = a.user_id and n.kind = d.kind and n.status = 'submitted')
  loop
    if private.tell(
      r.user_id,
      case when r.days < 0 then 'Your ' || r.kind || ' has ended'
           when r.days = 0 then 'Your ' || r.kind || ' ends today'
           else 'Your ' || r.kind || ' ends in ' || r.days || case when r.days = 1 then ' day' else ' days' end end,
      case when r.days < 0 then 'You can''t go online until you send the new one and we approve it.' else 'Send a photo of the new one so you can keep driving.' end,
      '/become-a-driver',
      concat_ws('-', 'driver-document', r.user_id, r.kind, r.expires, case when r.days < 0 then 'ended' when r.days = 0 then '0' when r.days <= 7 then '7' else '30' end)
    ) then
      v_sent := v_sent + 1;
    end if;
  end loop;
  return v_sent;
end;
$$;

/* A driver who never applied in the app has no dates here, so nothing stops them. */
create or replace function private.stop_expired_driver()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
begin
  -- Good through the last day.
  select case when a.license_expires < private.pacific_today() then 'license' else 'insurance' end into v_kind
  from public.driver_applications a
  where a.user_id = new.driver_id and a.status = 'approved'
    and (a.license_expires < private.pacific_today() or a.insurance_expires < private.pacific_today());
  if v_kind is not null then
    raise exception 'Your % has ended. Send the new one from Account to go online.', v_kind using errcode = 'P0001', hint = 'expired';
  end if;
  return new;
end;
$$;
revoke all on function private.stop_expired_driver() from public, anon, authenticated;
drop trigger if exists driver_shifts_current_documents on public.driver_shifts;
create trigger driver_shifts_current_documents before insert on public.driver_shifts
  for each row execute function private.stop_expired_driver();

revoke all on function public.driver_checks_mode() from public, anon;
revoke all on function public.claim_driver_check(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.save_driver_check(uuid, text, text) from public, anon, authenticated;
revoke all on function public.find_driver_check(text, text, uuid) from public, anon, authenticated;
revoke all on function public.set_driver_check_status(uuid, text, timestamptz, text, timestamptz) from public, anon, authenticated;
revoke all on function public.review_driver_application(uuid, text, text) from public, anon;
revoke all on function public.can_add_driver_photo() from public, anon;
revoke all on function public.send_driver_renewal(text, date, text[]) from public, anon;
revoke all on function public.review_driver_renewal(uuid, text, timestamptz, boolean, text) from public, anon;
revoke all on function public.remind_driver_documents() from public, anon, authenticated;
grant execute on function public.driver_checks_mode() to authenticated, service_role;
grant execute on function public.claim_driver_check(uuid, uuid, text) to service_role;
grant execute on function public.save_driver_check(uuid, text, text) to service_role;
grant execute on function public.find_driver_check(text, text, uuid) to service_role;
grant execute on function public.set_driver_check_status(uuid, text, timestamptz, text, timestamptz) to service_role;
grant execute on function public.review_driver_application(uuid, text, text) to authenticated, service_role;
grant execute on function public.can_add_driver_photo() to authenticated, service_role;
grant execute on function public.send_driver_renewal(text, date, text[]) to authenticated, service_role;
grant execute on function public.review_driver_renewal(uuid, text, timestamptz, boolean, text) to authenticated, service_role;
grant execute on function public.remind_driver_documents() to service_role;

-- pg_cron is optional, as in 0009. Without it, no reminders are sent.
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available. Drivers will not be reminded.';
    return;
  end if;
  begin
    if not exists (select 1 from pg_extension where extname = 'pg_cron') then
      create extension pg_cron;
    end if;
  exception
    when others then
      raise warning 'pg_cron extension was not created: %', sqlerrm;
      return;
  end;
  perform cron.unschedule(jobid) from cron.job where jobname = 'remind-driver-documents';
  -- 17:05 UTC is 9 or 10 AM in California.
  perform cron.schedule('remind-driver-documents', '5 17 * * *', 'select public.remind_driver_documents()');
end;
$$;
