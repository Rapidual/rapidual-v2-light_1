-- Problem reports (founder decision, December 23, 2026).
--
-- The app has saved "Report a problem" to claims since 0003, and nobody could
-- see them. Now:
-- * Every new report is emailed right away. A trigger asks pg_net to call the
--   email-problem-report function. If that fails, a job tries again every five
--   minutes. A failed email never stops the report from being saved.
-- * An admin reads reports in the driver app through problem_reports(), and
--   closes one with set_report_status().
-- * "own claims" (0003) was FOR ALL, so a customer could rewrite, close, or
--   delete a report, or attach another customer's order. Members now add and
--   read their own.
-- * A store order can be reported. The app sent its id as order_id, which broke
--   the foreign key, so those reports were never saved.
--
-- Config, all of it set outside this repository. No address is in the code.
--   Vault report_email_url                https://<ref>.supabase.co/functions/v1/email-problem-report
--   Vault report_email_secret             a long random string
--   function secret REPORT_EMAIL_SECRET   the same string
--   function secret REPORT_EMAIL_TO       who gets the reports
--   function secret REPORT_EMAIL_FROM     a sender on a domain verified with Resend
--   function secret RESEND_API_KEY        a Resend key that can only send
-- Until they are set, reports wait and are sent once they are.

alter table public.claims
  add column retail_order_id uuid references public.retail_orders on delete set null,
  add column resolved_at timestamptz;
create index claims_status_created_idx on public.claims (status, created_at desc);
comment on table public.claims is
  'Problem reports from customers. Members add and read their own. Admins read them through problem_reports().';

-- ── What a customer may send ───────────────────────────────
create or replace function public.clean_problem_report()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- The app has one report screen and sends whichever id it was opened with.
  if new.order_id is not null and new.retail_order_id is null
     and not exists (select 1 from public.orders o where o.id = new.order_id)
     and exists (select 1 from public.retail_orders r where r.id = new.order_id) then
    new.retail_order_id := new.order_id;
    new.order_id := null;
  end if;
  new.details := nullif(left(btrim(coalesce(new.details, '')), 2000), '');
  -- Build 14 sends the photo's address on the phone. Nobody else can open that.
  if new.photo_path is not null
     and (split_part(new.photo_path, '/', 1) is distinct from new.user_id::text or position('..' in new.photo_path) > 0) then
    new.photo_path := null;
  end if;
  if coalesce(auth.role(), '') = 'authenticated' then
    new.status := 'open';
    new.resolved_at := null;
    new.created_at := now();
    if (select count(*) from public.claims c where c.user_id = new.user_id and c.created_at > now() - interval '1 day') >= 20 then
      raise exception 'Too many reports today. Please call us.' using errcode = '54000';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.clean_problem_report() from public, anon, authenticated;
create trigger claims_clean before insert on public.claims
  for each row execute procedure public.clean_problem_report();

drop policy if exists "own claims" on public.claims;
create policy "member reads own reports" on public.claims
  for select to authenticated using (auth.uid() = user_id);
create policy "member adds own reports" on public.claims
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and issue in ('missing', 'damage', 'redo', 'late', 'other')
    and (order_id is null or exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()))
    and (retail_order_id is null or exists (select 1 from public.retail_orders r where r.id = retail_order_id and r.user_id = auth.uid()))
  );
revoke all on table public.claims from public, anon, authenticated;
grant select, insert on table public.claims to authenticated;
grant select, insert, update, delete on table public.claims to service_role;

-- A laundry order's admin could already open its photos. A store order's could not.
drop policy if exists "admin reads custody files" on storage.objects;
create policy "admin reads custody files" on storage.objects
  for select to authenticated
  using (bucket_id = 'custody-photos' and public.is_admin());

-- ── Email queue ────────────────────────────────────────────
create table private.report_emails (
  claim_id   uuid primary key references public.claims on delete cascade,
  queued_at  timestamptz not null default now(),
  claimed_at timestamptz,
  attempts   integer not null default 0,
  sent_at    timestamptz,
  last_error text
);
alter table private.report_emails enable row level security;
revoke all on table private.report_emails from public, anon, authenticated;
comment on table private.report_emails is
  'One row for each report that should be emailed. sent_at is set only after the email provider accepts it.';

create or replace function private.post_report_email(p_claim uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_body jsonb;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'report_email_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'report_email_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return false;
  end if;
  -- The request waits in a pg_net table, so it carries a signature, the report's
  -- id, and nothing the customer wrote.
  v_body := jsonb_build_object('claim_id', p_claim, 'requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-report-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')
    ),
    body := v_body,
    timeout_milliseconds := 20000
  );
  return true;
end;
$$;
revoke all on function private.post_report_email(uuid) from public, anon, authenticated;

create or replace function public.queue_report_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into private.report_emails (claim_id) values (new.id) on conflict do nothing;
  -- Before the email account is set up, the report still saves and still shows
  -- in the admin list. Only the server log says the email is waiting.
  if not private.post_report_email(new.id) then
    raise warning 'report % is saved. Its email waits until report_email_url and report_email_secret are in Vault', new.id;
  end if;
  return null;
exception when others then
  raise warning 'report email was not queued: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.queue_report_email() from public, anon, authenticated;
create trigger claims_email after insert on public.claims
  for each row execute procedure public.queue_report_email();

-- Hands one report to one sender. Two calls for the same report get one email.
create or replace function public.claim_report_email(p_claim uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_found uuid;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'service role only' using errcode = '42501';
  end if;
  update private.report_emails
  set claimed_at = now(), attempts = attempts + 1
  where claim_id = p_claim and sent_at is null
    and (claimed_at is null or claimed_at < now() - interval '2 minutes')
  returning claim_id into v_found;
  if v_found is null then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'id', c.id, 'issue', c.issue, 'details', c.details, 'photo_path', c.photo_path, 'created_at', c.created_at,
      'order_id', c.order_id, 'retail_order_id', c.retail_order_id,
      'customer_name', p.full_name, 'customer_phone', p.phone, 'customer_email', u.email
    )
    from public.claims c
    left join public.profiles p on p.id = c.user_id
    left join auth.users u on u.id = c.user_id
    where c.id = p_claim
  );
end;
$$;

create or replace function public.finish_report_email(p_claim uuid, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'service role only' using errcode = '42501';
  end if;
  update private.report_emails
  set sent_at = case when p_error is null then now() end,
      claimed_at = case when p_error is null then claimed_at end,
      last_error = left(p_error, 300)
  where claim_id = p_claim and sent_at is null;
end;
$$;

-- Twenty tries is about an hour and a half. Then the Reports list says it failed.
create or replace function public.retry_report_emails()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim uuid;
  v_posted integer := 0;
begin
  for v_claim in
    select claim_id from private.report_emails
    where sent_at is null and attempts < 20
      and queued_at < now() - interval '2 minutes'
      and (claimed_at is null or claimed_at < now() - interval '2 minutes')
    order by queued_at
    limit 20
  loop
    exit when not private.post_report_email(v_claim);
    v_posted := v_posted + 1;
  end loop;
  return v_posted;
end;
$$;

revoke all on function public.claim_report_email(uuid) from public, anon, authenticated;
revoke all on function public.finish_report_email(uuid, text) from public, anon, authenticated;
revoke all on function public.retry_report_emails() from public, anon, authenticated;
grant execute on function public.claim_report_email(uuid) to service_role;
grant execute on function public.finish_report_email(uuid, text) to service_role;
grant execute on function public.retry_report_emails() to service_role;

-- ── The admin list ─────────────────────────────────────────
create or replace function public.problem_reports(p_resolved boolean default false, p_limit integer default 100)
returns table (
  id uuid, created_at timestamptz, issue text, details text, photo_path text, status text, resolved_at timestamptz,
  order_id uuid, retail_order_id uuid, customer_name text, customer_phone text, email_state text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can read reports' using errcode = '42501';
  end if;
  return query
    select c.id, c.created_at, c.issue, c.details, c.photo_path, c.status, c.resolved_at,
           c.order_id, c.retail_order_id, p.full_name, p.phone,
           case
             when e.claim_id is null then 'none'
             when e.sent_at is not null then 'sent'
             when e.attempts >= 20 then 'failed'
             else 'waiting'
           end
    from public.claims c
    left join public.profiles p on p.id = c.user_id
    left join private.report_emails e on e.claim_id = c.id
    where (c.status = 'resolved') = coalesce(p_resolved, false)
    order by c.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;

create or replace function public.set_report_status(p_report uuid, p_resolved boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can close reports' using errcode = '42501';
  end if;
  update public.claims
  set status = case when p_resolved then 'resolved' else 'open' end,
      resolved_at = case when p_resolved then now() end
  where id = p_report;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.problem_reports(boolean, integer) from public, anon;
revoke all on function public.set_report_status(uuid, boolean) from public, anon;
grant execute on function public.problem_reports(boolean, integer) to authenticated;
grant execute on function public.set_report_status(uuid, boolean) to authenticated;

-- pg_cron is optional, as in 0009. Without it, only the first try runs.
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available. Report emails are tried once.';
    return;
  end if;
  begin
    create extension if not exists pg_cron;
  exception
    when others then
      raise warning 'pg_cron extension was not created: %', sqlerrm;
      return;
  end;
  perform cron.unschedule(jobid) from cron.job where jobname = 'retry-report-emails';
  perform cron.schedule('retry-report-emails', '*/5 * * * *', 'select public.retry_report_emails()');
end;
$$;
