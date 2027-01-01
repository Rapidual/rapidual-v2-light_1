-- Rollback for supabase/migrations/0010_push.sql
-- Run by hand. Do not put this file in supabase/migrations.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'flush-push-queue';
  end if;
exception
  when undefined_table or undefined_function then
    null;
end $$;

drop trigger if exists orders_status_push on public.orders;
drop trigger if exists retail_orders_status_push on public.retail_orders;
drop trigger if exists stops_assignment_push on public.stops;
drop function if exists public.enqueue_laundry_status_push();
drop function if exists public.enqueue_retail_status_push();
drop function if exists public.enqueue_stop_assignment_push();
drop function if exists public.flush_queued_pushes();
drop function if exists public.post_push_http(jsonb);
drop function if exists public.dispatch_push(uuid, text, text, jsonb, text, text);
drop function if exists public.register_push_token(text, text, text);
drop function if exists public.unregister_push_token(text);

drop policy if exists "read own tokens" on public.push_tokens;
alter table public.push_tokens drop constraint if exists push_tokens_token_key;
alter table public.push_tokens drop constraint if exists push_tokens_pkey;
alter table public.push_tokens drop column if exists id;
alter table public.push_tokens drop column if exists app;
alter table public.push_tokens add primary key (token);
create policy "own tokens" on public.push_tokens
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant insert, update, delete on public.push_tokens to authenticated;

alter table public.notifications drop column if exists dedupe_key;
drop table if exists public.push_dispatches;
drop table if exists private.push_dispatch;
