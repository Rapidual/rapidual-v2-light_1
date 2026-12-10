-- B-209. A push whose HTTP post fails inside a trigger used to roll back the
-- dispatch row with the caught subtransaction, so nothing remained to retry.
-- The customer write still committed. This migration keeps the row, retries it
-- on a one-minute flush, and dead-letters it after five attempts.
--
-- 0013 owns private.backend_errors and record_backend_error. This file only
-- keeps the same pinned columns and the same function body as 0013. It does
-- not schedule the unacknowledged-row cron, and its rollback does not drop
-- either object.
--
-- Flush schedule becomes every minute. Runs take pg_try_advisory_lock and
-- FOR UPDATE SKIP LOCKED so two ticks cannot drain the same row.
-- flush-push-queue only records retries and dead letters, then returns, so
-- pg_cron commits that work. push-dead-letters is a second job that raises
-- when an unacknowledged dead letter already exists. No COMMIT inside a job.
--
-- Rollback: supabase/rollbacks/0017_push_outbox.sql

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.backend_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null,
  sqlstate text,
  message text not null,
  context jsonb not null default '{}'::jsonb,
  acknowledged_at timestamptz
);

alter table private.backend_errors add column if not exists sqlstate text;
alter table private.backend_errors add column if not exists context jsonb not null default '{}'::jsonb;
alter table private.backend_errors add column if not exists acknowledged_at timestamptz;
alter table private.backend_errors enable row level security;
revoke all on table private.backend_errors from public, anon, authenticated;

create index if not exists backend_errors_unacked_idx
  on private.backend_errors (id)
  where acknowledged_at is null;

-- Same helper and function body as 0013. CREATE OR REPLACE so either
-- migration can land first and the result is one function.
create or replace function private.redact_sensitive(p_text text)
returns text
language sql
immutable
as $$
  select left(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            coalesce(p_text, ''),
            '(sk|rk)_(test|live)_[A-Za-z0-9]+',
            '[redacted]',
            'gi'
          ),
          'whsec_[A-Za-z0-9]+',
          '[redacted]',
          'gi'
        ),
        'pi_[A-Za-z0-9]+_secret_[A-Za-z0-9]+',
        '[redacted]',
        'gi'
      ),
      '[0-9]{13,19}',
      '[redacted]',
      'g'
    ),
    500
  );
$$;

revoke all on function private.redact_sensitive(text) from public, anon, authenticated, service_role;

-- Same signature as 0013: (source, message, sqlstate, context) returns bigint.
create or replace function public.record_backend_error(
  p_source text,
  p_message text,
  p_sqlstate text default null,
  p_context jsonb default '{}'::jsonb
) returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
  v_context jsonb := '{}'::jsonb;
  v_key text;
  v_val jsonb;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'backend errors are service-role only' using errcode = '42501';
  end if;
  if p_source is null or btrim(p_source) = '' or p_message is null or btrim(p_message) = '' then
    raise exception 'source and message are required' using errcode = '22023';
  end if;

  if p_context is not null and jsonb_typeof(p_context) = 'object' then
    for v_key, v_val in select * from jsonb_each(p_context)
    loop
      if lower(v_key) in (
        'secret', 'password', 'authorization', 'apikey', 'api_key', 'stripe-signature',
        'client_secret', 'clientsecret', 'cvc', 'cvv', 'pan', 'card_number', 'card',
        'payment_method', 'stripe_signature'
      ) then
        continue;
      end if;
      if jsonb_typeof(v_val) = 'string' then
        v_context := v_context || jsonb_build_object(left(v_key, 80), to_jsonb(private.redact_sensitive(v_val #>> '{}')));
      elsif jsonb_typeof(v_val) in ('number', 'boolean') then
        v_context := v_context || jsonb_build_object(left(v_key, 80), v_val);
      end if;
    end loop;
  end if;

  insert into private.backend_errors (source, sqlstate, message, context)
  values (
    left(btrim(p_source), 200),
    nullif(left(coalesce(p_sqlstate, ''), 16), ''),
    left(private.redact_sensitive(p_message), 500),
    v_context
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.record_backend_error(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_backend_error(text, text, text, jsonb) to service_role;


alter table public.push_dispatches
  add column if not exists attempt_count integer not null default 0,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists last_error text,
  add column if not exists request_id bigint,
  add column if not exists dead_at timestamptz,
  add column if not exists dead_acknowledged_at timestamptz;

create index if not exists push_dispatches_retry_idx
  on public.push_dispatches (next_attempt_at)
  where dead_at is null and delivered_at is null and next_attempt_at is not null;

comment on column public.push_dispatches.dead_at is
  'Set after 5 failed posts. Clear dead_acknowledged_at is what makes the flush raise. last_error has no secrets.';

-- Return type changes, so the 0012 function has to be dropped.
drop function if exists public.post_push_http(jsonb);

create function public.post_push_http(p_body jsonb)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  select d.function_url, d.secret
    into v_url, v_secret
  from private.push_dispatch d
  where d.id = 1;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return null;
  end if;

  select net.http_post(
    url := v_url,
    body := p_body,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-secret', v_secret
    ),
    timeout_milliseconds := 5000
  )
  into v_request_id;
  return v_request_id;
end;
$$;

-- The insert is outside the exception block, so a failed post does not
-- discard the row. The trigger sets push.source before calling this.
create or replace function public.dispatch_push(
  p_user uuid,
  p_dedupe text,
  p_event text,
  p_facts jsonb,
  p_icon text,
  p_url text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_state text;
  v_msg text;
  v_source text;
begin
  insert into public.push_dispatches (dedupe_key, user_id, event, facts, icon, url)
  values (p_dedupe, p_user, p_event, p_facts, p_icon, p_url)
  on conflict (dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    return;
  end if;

  begin
    update public.push_dispatches
      set request_id = public.post_push_http(jsonb_build_object(
        'userId', p_user,
        'dedupeKey', p_dedupe,
        'event', p_event,
        'facts', coalesce(p_facts, '{}'::jsonb),
        'icon', p_icon,
        'url', p_url
      ))
      where dedupe_key = p_dedupe;
  exception
    when others then
      v_state := sqlstate;
      v_msg := left(sqlerrm, 500);
      v_source := coalesce(nullif(current_setting('push.source', true), ''), 'dispatch_push');
      update public.push_dispatches
        set attempt_count = 1,
            next_attempt_at = now() + interval '1 minute',
            last_error = v_msg
        where dedupe_key = p_dedupe;
      begin
        perform private.record_http_dispatch_error(v_source, v_state, v_msg);
        perform public.record_backend_error(
          v_source, v_msg, v_state, jsonb_build_object('dedupe_key', p_dedupe)
        );
      exception
        when others then
          raise warning 'push failure was only stored on the dispatch row: %', sqlerrm;
      end;
  end;
end;
$$;

-- Direct customer pushes (payment needed, counted charge). Same outbox.
create or replace function public.enqueue_customer_push(
  p_user uuid,
  p_dedupe text,
  p_title text,
  p_body text,
  p_url text,
  p_event text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_state text;
  v_msg text;
  v_id bigint;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'customer pushes are service-role only' using errcode = '42501';
  end if;
  if p_user is null or p_dedupe is null or btrim(p_dedupe) = ''
     or p_title is null or btrim(p_title) = '' or p_body is null or btrim(p_body) = '' then
    raise exception 'user, dedupe key, title, and body are required' using errcode = '22023';
  end if;

  insert into public.push_dispatches (
    dedupe_key, user_id, event, title, body, icon, url
  ) values (
    p_dedupe, p_user, nullif(btrim(coalesce(p_event, '')), ''), p_title, p_body, 'notifications', p_url
  )
  on conflict (dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    return jsonb_build_object('ok', true, 'deduped', true, 'dedupe_key', p_dedupe);
  end if;

  begin
    v_id := public.post_push_http(jsonb_build_object(
      'userId', p_user,
      'dedupeKey', p_dedupe,
      'event', nullif(btrim(coalesce(p_event, '')), ''),
      'title', p_title,
      'body', p_body,
      'icon', 'notifications',
      'url', p_url
    ));
    update public.push_dispatches
      set request_id = v_id
      where dedupe_key = p_dedupe;
    return jsonb_build_object('ok', true, 'queued', true, 'dedupe_key', p_dedupe, 'request_id', v_id);
  exception
    when others then
      v_state := sqlstate;
      v_msg := left(sqlerrm, 500);
      update public.push_dispatches
        set attempt_count = 1,
            next_attempt_at = now() + interval '1 minute',
            last_error = v_msg
        where dedupe_key = p_dedupe;
      perform public.record_backend_error(
        'enqueue_customer_push', v_msg, v_state, jsonb_build_object('dedupe_key', p_dedupe)
      );
      return jsonb_build_object('ok', true, 'queued', true, 'retry', true, 'dedupe_key', p_dedupe);
  end;
end;
$$;

revoke all on function public.enqueue_customer_push(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.enqueue_customer_push(uuid, text, text, text, text, text) to service_role;

-- -1 means another run holds the lock and this one did nothing.
create or replace function public.flush_push_outbox_work()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.push_dispatches%rowtype;
  v_count int := 0;
  v_id bigint;
  v_state text;
  v_msg text;
  v_next int;
begin
  if not pg_try_advisory_lock(4815162342) then
    return -1;
  end if;

  begin
    for v_row in
      select *
      from public.push_dispatches
      where dead_at is null
        and delivered_at is null
        and (
          (next_attempt_at is not null and next_attempt_at <= now())
          or (
            not_before is not null
            and not_before <= now()
            and push_attempted_at is null
            and next_attempt_at is null
          )
        )
      order by created_at
      for update skip locked
    loop
      begin
        v_id := public.post_push_http(jsonb_build_object(
          'userId', v_row.user_id,
          'dedupeKey', v_row.dedupe_key,
          'event', v_row.event,
          'facts', coalesce(v_row.facts, '{}'::jsonb),
          'title', v_row.title,
          'body', v_row.body,
          'icon', v_row.icon,
          'url', v_row.url
        ));
        update public.push_dispatches
          set request_id = coalesce(v_id, request_id),
              next_attempt_at = null
          where dedupe_key = v_row.dedupe_key;
        v_count := v_count + 1;
      exception
        when others then
          v_state := sqlstate;
          v_msg := left(sqlerrm, 500);
          v_next := v_row.attempt_count + 1;
          if v_next >= 5 then
            update public.push_dispatches
              set attempt_count = v_next,
                  dead_at = now(),
                  next_attempt_at = null,
                  last_error = v_msg
              where dedupe_key = v_row.dedupe_key;
            perform public.record_backend_error(
              'flush_push_outbox', v_msg, v_state,
              jsonb_build_object('dedupe_key', v_row.dedupe_key, 'dead', true)
            );
          else
            update public.push_dispatches
              set attempt_count = v_next,
                  next_attempt_at = now() + (interval '1 minute' * power(2, greatest(v_next - 1, 0))),
                  last_error = v_msg
              where dedupe_key = v_row.dedupe_key;
            perform public.record_backend_error(
              'flush_push_outbox', v_msg, v_state,
              jsonb_build_object('dedupe_key', v_row.dedupe_key, 'attempt', v_next)
            );
          end if;
      end;
    end loop;

    perform pg_advisory_unlock(4815162342);
    return v_count;
  exception
    when others then
      perform pg_advisory_unlock(4815162342);
      raise;
  end;
end;
$$;

create or replace function public.flush_queued_pushes()
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.flush_push_outbox_work();
end;
$$;

create or replace function public.raise_if_push_dead()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  select count(*)::int into n
  from public.push_dispatches
  where dead_at is not null
    and dead_acknowledged_at is null;
  if n > 0 then
    raise exception 'push flush has % unacknowledged dead letter(s)', n
      using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.flush_push_outbox_work() from public, anon, authenticated;
revoke all on function public.raise_if_push_dead() from public, anon, authenticated;

-- Name the trigger on the error row. The insert in dispatch_push is already
-- outside the post's exception block, so this setting is not rolled back.
create or replace function public.enqueue_laundry_status_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_key text;
  v_icon text;
  v_driver text;
begin
  if new.stage is not distinct from old.stage then
    return new;
  end if;

  if new.stage = 'picked_up' then
    v_event := 'laundry.picked_up';
    v_key := 'picked_up';
    v_icon := 'checkmark-circle';
  elsif new.stage = 'at_washhq' then
    v_event := 'laundry.at_washhq';
    v_key := 'at_washhq';
    v_icon := 'business';
  elsif new.stage = 'driver_enroute_delivery' then
    v_event := 'laundry.out_for_return';
    v_key := 'out_for_return';
    v_icon := 'car';
    select nullif(btrim(p.full_name), '')
      into v_driver
    from stops s
    join profiles p on p.id = s.assigned_driver_id
    where s.order_id = new.id
      and s.kind = 'laundry_return'
      and s.assigned_driver_id is not null
    limit 1;
  elsif new.stage = 'delivered' then
    v_event := 'laundry.delivered';
    v_key := 'delivered';
    v_icon := 'home';
  else
    return new;
  end if;

  perform set_config('push.source', 'enqueue_laundry_status_push', true);
  begin
    perform public.dispatch_push(
      new.user_id,
      'laundry:' || new.id::text || ':' || v_key,
      v_event,
      jsonb_strip_nulls(jsonb_build_object(
        'bagCount', new.bag_count,
        'driverName', v_driver
      )),
      v_icon,
      '/orders/' || new.id::text
    );
  exception
    when others then
      perform private.record_http_dispatch_error('enqueue_laundry_status_push', sqlstate, sqlerrm);
      raise warning 'push enqueue failed for order %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.enqueue_retail_status_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_key text;
  v_icon text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'out_for_delivery' then
    v_event := 'retail.out_for_delivery';
    v_key := 'out_for_delivery';
    v_icon := 'car';
  elsif new.status = 'delivered' then
    v_event := 'retail.delivered';
    v_key := 'delivered';
    v_icon := 'home';
  else
    return new;
  end if;

  perform set_config('push.source', 'enqueue_retail_status_push', true);
  begin
    perform public.dispatch_push(
      new.user_id,
      'retail:' || new.id::text || ':' || v_key,
      v_event,
      '{}'::jsonb,
      v_icon,
      '/orders/' || new.id::text
    );
  exception
    when others then
      perform private.record_http_dispatch_error('enqueue_retail_status_push', sqlstate, sqlerrm);
      raise warning 'push enqueue failed for retail order %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.enqueue_stop_assignment_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.assigned_driver_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.assigned_driver_id is not distinct from old.assigned_driver_id then
    return new;
  end if;

  perform set_config('push.source', 'enqueue_stop_assignment_push', true);
  begin
    perform public.dispatch_push(
      new.assigned_driver_id,
      'assign:' || new.id::text || ':' || new.assigned_driver_id::text,
      'driver.stop_assigned',
      jsonb_strip_nulls(jsonb_build_object(
        'kind', new.kind,
        'serviceDate', to_char(new.service_date, 'YYYY-MM-DD')
      )),
      'map',
      '/stop/' || new.id::text
    );
  exception
    when others then
      perform private.record_http_dispatch_error('enqueue_stop_assignment_push', sqlstate, sqlerrm);
      raise warning 'push enqueue failed for stop %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    return;
  end if;
  begin
    perform cron.unschedule('flush-push-queue');
  exception
    when others then
      null;
  end;
  begin
    perform cron.unschedule('push-dead-letters');
  exception
    when others then
      null;
  end;
  begin
    -- Returns normally. pg_cron commits the dead letters with the job.
    perform cron.schedule('flush-push-queue', '* * * * *', 'select public.flush_push_outbox_work()');
  exception
    when others then
      raise warning 'push queue was not rescheduled: %', sqlerrm;
  end;
  begin
    -- Separate job, separate transaction. A dead letter written by an earlier
    -- flush is already committed, so this raise does not erase it.
    perform cron.schedule('push-dead-letters', '* * * * *', 'select public.raise_if_push_dead()');
  exception
    when others then
      raise warning 'push dead-letter check was not scheduled: %', sqlerrm;
  end;
end $$;
