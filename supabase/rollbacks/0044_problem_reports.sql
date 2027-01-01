-- Puts back 0003's claims table and policy. The reports stay.
-- Refuses while a report names a store order, because that link has nowhere to go.
-- To drop those links: set rapidual.drop_report_links = 'yes' first.
-- No transaction of its own. Run under psql -1.

do $$
begin
  if exists (select 1 from public.claims where retail_order_id is not null)
     and coalesce(current_setting('rapidual.drop_report_links', true), '') <> 'yes' then
    raise exception 'Some reports name a store order. Export them, then set rapidual.drop_report_links to yes.';
  end if;
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'retry-report-emails';
  end if;
end;
$$;

drop function if exists public.set_report_status(uuid, boolean);
drop function if exists public.problem_reports(boolean, integer);
drop function if exists public.retry_report_emails();
drop function if exists public.finish_report_email(uuid, text);
drop function if exists public.claim_report_email(uuid);
drop trigger if exists claims_email on public.claims;
drop function if exists public.queue_report_email();
drop function if exists private.post_report_email(uuid);
drop table if exists private.report_emails;
drop trigger if exists claims_clean on public.claims;
drop function if exists public.clean_problem_report();

drop policy if exists "admin reads custody files" on storage.objects;
drop policy if exists "member adds own reports" on public.claims;
drop policy if exists "member reads own reports" on public.claims;
drop policy if exists "own claims" on public.claims;
create policy "own claims" on public.claims for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant all on table public.claims to anon, authenticated, service_role;

drop index if exists public.claims_status_created_idx;
alter table public.claims drop column if exists resolved_at, drop column if exists retail_order_id;
comment on table public.claims is null;
