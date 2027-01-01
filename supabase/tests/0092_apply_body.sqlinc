-- Feedback from testers, from any screen, signed in or not. Off until app_settings.beta_feedback says so.
--
-- * The app sends one row: what they said, and where they were. It makes the id, so sending twice saves once.
-- * Each one is on the admin's Reports tab and in every admin's notifications at once. It's also emailed the way
--   problem reports are (0044), once that email is set up.
-- * An admin can answer. The answer goes to the tester's notifications.

insert into public.app_settings (key, value) values ('beta_feedback', '{"enabled": false}') on conflict (key) do nothing;

create table if not exists public.feedback (
  id          uuid primary key,
  user_id     uuid references public.profiles on delete cascade,
  -- Made up by the app when it's installed. Only for the limit on people who aren't signed in.
  install_id  text not null,
  kind        text not null check (kind in ('problem', 'idea', 'praise')),
  message     text not null check (length(message) between 1 and 2000),
  screen      text not null,
  photo_path  text,
  -- App version, build, phone, connection, the last few screens, and the last few errors. Never what's on them.
  context     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  answer      text,
  email_attempts   integer not null default 0,
  email_claimed_at timestamptz,
  email_sent_at    timestamptz,
  email_error      text
);
create index if not exists feedback_open_idx on public.feedback (created_at desc) where resolved_at is null;
create index if not exists feedback_user_idx on public.feedback (user_id, created_at desc);
create index if not exists feedback_install_idx on public.feedback (install_id, created_at desc);
alter table public.feedback enable row level security;
revoke all on table public.feedback from public, anon, authenticated;
grant select, insert, update, delete on table public.feedback to service_role;
comment on table public.feedback is 'What testers sent from the app. Read and written only through functions.';

insert into storage.buckets (id, name, public) values ('feedback-photos', 'feedback-photos', false) on conflict (id) do nothing;
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    execute $q$update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg', 'image/png'] where id = 'feedback-photos'$q$;
  end if;
end;
$$;

create or replace function public.feedback_open()
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'beta_feedback'), false) $$;

drop policy if exists "testers add feedback photos" on storage.objects;
create policy "testers add feedback photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'feedback-photos' and (storage.foldername(name))[1] = auth.uid()::text and public.feedback_open());
drop policy if exists "admins read feedback photos" on storage.objects;
create policy "admins read feedback photos" on storage.objects for select to authenticated
  using (bucket_id = 'feedback-photos' and public.is_admin());

create or replace function private.post_feedback_email(p_feedback uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_body jsonb;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'report_email_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'report_email_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then return false; end if;
  -- It waits in a pg_net table, so it carries an id and a signature, and nothing anyone wrote.
  v_body := jsonb_build_object('feedback_id', p_feedback, 'requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(url := v_url, body := v_body, timeout_milliseconds := 20000,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-report-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')));
  return true;
end;
$$;

create or replace function public.send_feedback(p_id uuid, p_install text, p_kind text, p_message text, p_screen text, p_photo text default null, p_context jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := (select p.id from public.profiles p where p.id = auth.uid());
  v_message text := left(btrim(coalesce(p_message, '')), 2000);
  v_install text := left(btrim(coalesce(p_install, '')), 64);
  v_context jsonb := case when jsonb_typeof(p_context) = 'object' and length(p_context::text) <= 6000 then p_context else '{}'::jsonb end;
begin
  if not public.feedback_open() then raise exception 'Feedback isn''t open right now. Please call us.' using errcode = 'P0001'; end if;
  if p_id is null or v_install = '' or p_kind is null or p_kind not in ('problem', 'idea', 'praise') then raise exception 'That didn''t send. Try again.' using errcode = '22023'; end if;
  if v_message = '' then raise exception 'Add a few words first.' using errcode = '22023'; end if;
  -- Sent before, and the answer got lost on the way back.
  if exists (select 1 from public.feedback f where f.id = p_id) then return p_id; end if;
  if v_user is not null then
    if (select count(*) from public.feedback f where f.user_id = v_user and f.created_at > now() - interval '1 day') >= 40 then
      raise exception 'That''s a lot for one day. Thank you! Please send more tomorrow, or call us.' using errcode = '54000';
    end if;
  elsif (select count(*) from public.feedback f where f.user_id is null and f.install_id = v_install and f.created_at > now() - interval '1 day') >= 5
     or (select count(*) from public.feedback f where f.user_id is null and f.created_at > now() - interval '1 day') >= 200 then
    raise exception 'Please sign in to send more, or call us.' using errcode = '54000';
  end if;
  insert into public.feedback (id, user_id, install_id, kind, message, screen, photo_path, context)
  values (p_id, v_user, v_install, p_kind, v_message, left(coalesce(nullif(btrim(p_screen), ''), 'unknown'), 120),
    -- Only a photo in their own folder.
    case when v_user is not null and split_part(p_photo, '/', 1) = v_user::text and position('..' in p_photo) = 0 then left(p_photo, 300) end, v_context)
  on conflict (id) do nothing;
  if not found then return p_id; end if;
  begin
    perform private.tell(a.id, case p_kind when 'problem' then 'A tester hit a problem' when 'idea' then 'A tester has an idea' else 'A tester said something nice' end,
      left(v_message, 140), '/reports', 'feedback-' || p_id || '-' || a.id)
      from public.profiles a where a.is_admin and a.id is distinct from v_user;
    perform private.post_feedback_email(p_id);
  exception when others then
    -- It's saved, and it's on the Reports tab.
    raise warning 'feedback % is saved, but nobody was told: %', p_id, sqlerrm;
  end;
  return p_id;
end;
$$;

create or replace function public.feedback_list(p_resolved boolean default false, p_limit integer default 100)
returns table (id uuid, created_at timestamptz, kind text, message text, screen text, photo_path text, context jsonb, name text, phone text, resolved_at timestamptz, answer text, can_answer boolean)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Only an admin can read feedback' using errcode = '42501'; end if;
  return query select f.id, f.created_at, f.kind, f.message, f.screen, f.photo_path, f.context, p.full_name, p.phone, f.resolved_at, f.answer, f.user_id is not null
    from public.feedback f left join public.profiles p on p.id = f.user_id
    where (f.resolved_at is not null) = coalesce(p_resolved, false)
    order by f.created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;

create or replace function public.resolve_feedback(p_id uuid, p_resolved boolean, p_answer text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v public.feedback;
  v_answer text := nullif(left(btrim(coalesce(p_answer, '')), 500), '');
begin
  if not public.is_admin() then raise exception 'Only an admin can close feedback' using errcode = '42501'; end if;
  update public.feedback f set resolved_at = case when p_resolved then coalesce(f.resolved_at, now()) end, answer = coalesce(v_answer, f.answer) where f.id = p_id returning * into v;
  if v.id is null then raise exception 'That feedback is gone' using errcode = 'P0002'; end if;
  if v_answer is not null and v.user_id is not null then
    perform private.tell(v.user_id, 'About your feedback', v_answer, '/notifications', 'feedback-answer-' || md5(v.id::text || v_answer));
  end if;
end;
$$;

-- ── Email, for the function that sends it ──
create or replace function public.claim_feedback_email(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v uuid;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then raise exception 'service role only' using errcode = '42501'; end if;
  update public.feedback set email_claimed_at = now(), email_attempts = email_attempts + 1
    where id = p_id and email_sent_at is null and (email_claimed_at is null or email_claimed_at < now() - interval '2 minutes') returning id into v;
  if v is null then return null; end if;
  return (select jsonb_build_object('id', f.id, 'kind', f.kind, 'message', f.message, 'screen', f.screen, 'context', f.context, 'photo_path', f.photo_path, 'created_at', f.created_at,
      'name', p.full_name, 'phone', p.phone, 'email', u.email)
    from public.feedback f left join public.profiles p on p.id = f.user_id left join auth.users u on u.id = f.user_id where f.id = p_id);
end;
$$;

create or replace function public.finish_feedback_email(p_id uuid, p_error text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then raise exception 'service role only' using errcode = '42501'; end if;
  update public.feedback set email_sent_at = case when p_error is null then now() end, email_claimed_at = case when p_error is null then email_claimed_at end, email_error = left(p_error, 300)
    where id = p_id and email_sent_at is null;
end;
$$;

create or replace function public.retry_feedback_emails()
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v uuid;
  n integer := 0;
begin
  for v in select id from public.feedback where email_sent_at is null and email_attempts < 20 and created_at < now() - interval '2 minutes' and created_at > now() - interval '14 days'
      and (email_claimed_at is null or email_claimed_at < now() - interval '2 minutes') order by created_at limit 20 loop
    exit when not private.post_feedback_email(v);
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function private.post_feedback_email(uuid), public.claim_feedback_email(uuid), public.finish_feedback_email(uuid, text), public.retry_feedback_emails(),
  public.feedback_open(), public.send_feedback(uuid, text, text, text, text, text, jsonb), public.feedback_list(boolean, integer), public.resolve_feedback(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_feedback_email(uuid), public.finish_feedback_email(uuid, text), public.retry_feedback_emails() to service_role;
-- Someone who can't sign in is who we most need to hear from.
grant execute on function public.feedback_open(), public.send_feedback(uuid, text, text, text, text, text, jsonb) to anon, authenticated, service_role;
grant execute on function public.feedback_list(boolean, integer), public.resolve_feedback(uuid, boolean, text) to authenticated;

-- pg_cron is optional, as in 0009. Without it, only the first try runs.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'retry-feedback-emails';
    perform cron.schedule('retry-feedback-emails', '*/5 * * * *', 'select public.retry_feedback_emails()');
  end if;
end;
$$;
