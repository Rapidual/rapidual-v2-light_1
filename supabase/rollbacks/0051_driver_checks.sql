-- Rollback for 0051. Approving goes back to the hand-made box in 0050. New licenses
-- and insurance that drivers sent are dropped, with the provider's ids. Statuses
-- 0050 doesn't know become "review", so nothing turns clear on the way back.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'remind-driver-documents';
  end if;
end;
$$;
drop trigger if exists driver_shifts_current_documents on public.driver_shifts;
drop function if exists private.stop_expired_driver();
drop function if exists public.remind_driver_documents();
drop function if exists public.review_driver_renewal(uuid, text, timestamptz, boolean, text);
drop function if exists public.send_driver_renewal(text, date, text[]);
drop table if exists public.driver_renewals;
drop policy if exists "admin reads driver documents" on storage.objects;
drop policy if exists "applicant or admin reads driver documents" on storage.objects;
create policy "applicant or admin reads driver documents" on storage.objects
  for select to authenticated
  using (bucket_id = 'driver-documents' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
drop policy if exists "applicant adds driver documents" on storage.objects;
create policy "applicant adds driver documents" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'driver-documents' and (storage.foldername(name))[1] = auth.uid()::text and public.can_edit_driver_application());
drop function if exists public.can_add_driver_photo();
drop function if exists public.set_driver_check_status(uuid, text, timestamptz, text, timestamptz);
drop function if exists public.find_driver_check(text, text, uuid);
drop function if exists public.save_driver_check(uuid, text, text);
drop function if exists public.claim_driver_check(uuid, uuid, text);
drop function if exists public.review_driver_application(uuid, text, text);
drop function if exists public.driver_checks_mode();
drop function if exists private.driver_checks_mode();
drop trigger if exists driver_applications_recheck_name on public.driver_applications;
drop function if exists private.recheck_driver_name();
drop function if exists private.tell_admins(text, text, text);
drop function if exists private.tell(uuid, text, text, text, text);
drop table if exists private.driver_checks;
delete from public.driver_application_events where event in ('check_started', 'check_result', 'renewal_sent', 'renewal_approved', 'renewal_returned');
alter table public.driver_application_events drop constraint driver_application_events_event_check;
alter table public.driver_application_events add constraint driver_application_events_event_check
  check (event in ('submitted', 'approved', 'needs_changes', 'declined'));
alter table public.driver_applications drop constraint driver_applications_background_check_check;
update public.driver_applications set background_check = case background_check when 'invited' then 'pending' when 'suspended' then 'pending' when 'canceled' then 'not_started' else 'review' end
where background_check not in ('not_started', 'pending', 'clear', 'review');
alter table public.driver_applications add constraint driver_applications_background_check_check
  check (background_check in ('not_started', 'pending', 'clear', 'review'));
alter table public.driver_applications drop column if exists background_checked_at;
delete from public.app_settings where key = 'driver_background_checks';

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
revoke all on function public.review_driver_application(uuid, text, text, boolean) from public, anon;
grant execute on function public.review_driver_application(uuid, text, text, boolean) to authenticated, service_role;
drop function if exists private.driver_application_missing(uuid);
drop function if exists private.pacific_today();
