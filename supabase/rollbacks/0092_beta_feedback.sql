-- Undoes 0092. What testers sent is deleted, so export it first: select * from public.feedback;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'retry-feedback-emails';
  end if;
end;
$$;
drop policy if exists "testers add feedback photos" on storage.objects;
drop policy if exists "admins read feedback photos" on storage.objects;
drop function if exists public.retry_feedback_emails(), public.finish_feedback_email(uuid, text), public.claim_feedback_email(uuid), public.resolve_feedback(uuid, boolean, text), public.feedback_list(boolean, integer),
  public.send_feedback(uuid, text, text, text, text, text, jsonb), private.post_feedback_email(uuid), public.feedback_open();
drop table if exists public.feedback;
-- Storage refuses to drop a bucket that still has photos. An empty, private one does no harm.
do $$
begin
  if not exists (select 1 from storage.objects where bucket_id = 'feedback-photos') then
    delete from storage.buckets where id = 'feedback-photos';
  end if;
exception when others then
  raise notice 'the empty feedback-photos bucket stays: %', sqlerrm;
end;
$$;
delete from public.app_settings where key = 'beta_feedback';
