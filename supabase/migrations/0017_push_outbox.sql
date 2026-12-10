-- B-209. A push whose HTTP post fails inside a trigger used to roll back the
-- dispatch row with the caught subtransaction, so nothing remained to retry.
-- The customer write still committed. This migration keeps the row, retries it
-- on a one-minute flush, and dead-letters it after five attempts.
--
-- 0013 owns private.backend_errors and record_backend_error. This file does
-- not create or replace either object. A push retry is not an operator
-- alert. One backend_errors row is written when the row is dead-lettered,
-- and it stays unacknowledged until the dead letter is acknowledged.
-- Setting push_dispatches.dead_acknowledged_at acknowledges that row too.
--
-- Flush schedule becomes every minute. Runs take pg_try_advisory_lock and
-- FOR UPDATE SKIP LOCKED so two ticks cannot drain the same row.
-- flush-push-queue only records retries and dead letters, then returns, so
-- pg_cron commits that work. push-dead-letters is a second job that raises
-- when an unacknowledged dead letter already exists. No COMMIT inside a job.
--
-- Rollback: supabase/rollbacks/0017_push_outbox.sql

do $$
begin
  if to_regclass('private.backend_errors') is null then
    raise exception 'migration 0013_stripe_charge_rejects is not applied: private.backend_errors is missing'
      using errcode = 'P0001';
  end if;
  if to_regprocedure('public.record_backend_error(text, text, text, jsonb)') is null then
    raise exception 'migration 0013_stripe_charge_rejects is not applied: public.record_backend_error is missing'
      using errcode = 'P0001';
  end if;
end $$;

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

-- The push secret lives in Vault. The queued pg_net request gets a signature,
-- never the secret itself. send-push reads the same Vault row when it runs.
create or replace function public.push_dispatch_secret()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.decrypted_secret
  from vault.decrypted_secrets s
  where s.name = 'push_dispatch_secret'
  limit 1;
$$;

revoke all on function public.push_dispatch_secret() from public, anon, authenticated;
grant execute on function public.push_dispatch_secret() to service_role;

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
  v_signature text;
begin
  select d.function_url
    into v_url
  from private.push_dispatch d
  where d.id = 1;

  v_secret := public.push_dispatch_secret();

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return null;
  end if;

  v_signature := encode(
    extensions.hmac(
      convert_to(p_body::text, 'utf8'),
      convert_to(v_secret, 'utf8'),
      'sha256'
    ),
    'hex'
  );

  select net.http_post(
    url := v_url,
    body := p_body,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-signature', v_signature
    ),
    timeout_milliseconds := 5000
  )
  into v_request_id;
  return v_request_id;
end;
$$;

revoke all on function public.post_push_http(jsonb) from public, anon, authenticated;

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
  v_id bigint;
begin
  insert into public.push_dispatches (dedupe_key, user_id, event, facts, icon, url)
  values (p_dedupe, p_user, p_event, p_facts, p_icon, p_url)
  on conflict (dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    return;
  end if;

  begin
    v_id := public.post_push_http(jsonb_build_object(
      'userId', p_user,
      'dedupeKey', p_dedupe,
      'event', p_event,
      'facts', coalesce(p_facts, '{}'::jsonb),
      'icon', p_icon,
      'url', p_url
    ));
    if v_id is null then
      update public.push_dispatches
        set attempt_count = 1,
            next_attempt_at = now() + interval '1 minute',
            last_error = 'push target is not configured'
        where dedupe_key = p_dedupe;
    else
      update public.push_dispatches
        set request_id = v_id
        where dedupe_key = p_dedupe;
    end if;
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
    if v_id is null then
      update public.push_dispatches
        set attempt_count = 1,
            next_attempt_at = now() + interval '1 minute',
            last_error = 'push target is not configured'
        where dedupe_key = p_dedupe;
      return jsonb_build_object('ok', true, 'queued', true, 'retry', true, 'dedupe_key', p_dedupe);
    end if;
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
      return jsonb_build_object('ok', true, 'queued', true, 'retry', true, 'dedupe_key', p_dedupe);
  end;
end;
$$;

revoke all on function public.enqueue_customer_push(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.enqueue_customer_push(uuid, text, text, text, text, text) to service_role;

-- One backend_errors row, written only when the dispatch becomes a dead
-- letter. Acknowledging the dead letter acknowledges this row.
create or replace function private.fail_push_attempt(
  p_dedupe text,
  p_attempt int,
  p_message text,
  p_sqlstate text,
  p_nonretry boolean
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg text := left(coalesce(nullif(btrim(p_message), ''), 'push failed'), 500);
begin
  if p_nonretry or p_attempt >= 5 then
    update public.push_dispatches
      set attempt_count = p_attempt,
          dead_at = now(),
          next_attempt_at = null,
          request_id = null,
          last_error = v_msg
      where dedupe_key = p_dedupe
        and dead_at is null;
    if not found then
      return;
    end if;
    perform public.record_backend_error(
      'flush_push_outbox', v_msg, nullif(left(coalesce(p_sqlstate, ''), 16), ''),
      jsonb_build_object('dedupe_key', p_dedupe, 'dead', true)
    );
    return;
  end if;

  update public.push_dispatches
    set attempt_count = p_attempt,
        next_attempt_at = now() + (interval '1 minute' * power(2, greatest(p_attempt - 1, 0))),
        request_id = null,
        last_error = v_msg
    where dedupe_key = p_dedupe
      and dead_at is null;
end;
$$;

revoke all on function private.fail_push_attempt(text, integer, text, text, boolean)
  from public, anon, authenticated, service_role;

create or replace function public.acknowledge_push_dead_error()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.dead_acknowledged_at is null or old.dead_acknowledged_at is not null then
    return new;
  end if;
  update private.backend_errors
    set acknowledged_at = coalesce(acknowledged_at, now())
    where source = 'flush_push_outbox'
      and context->>'dedupe_key' = new.dedupe_key
      and acknowledged_at is null;
  return new;
end;
$$;

revoke all on function public.acknowledge_push_dead_error() from public, anon, authenticated;

drop trigger if exists push_dispatches_acknowledge_error on public.push_dispatches;
create trigger push_dispatches_acknowledge_error
  after update of dead_acknowledged_at on public.push_dispatches
  for each row
  execute procedure public.acknowledge_push_dead_error();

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
  v_status int;
  v_timed_out boolean;
  v_http_error text;
begin
  if not pg_try_advisory_lock(4815162342) then
    return -1;
  end if;

  begin
    -- A queued request is not done until send-push answers. 4xx stops, except
    -- 408 and 429. 5xx and a timeout use the same backoff as a thrown post.
    for v_row in
      select *
      from public.push_dispatches
      where dead_at is null
        and delivered_at is null
        and request_id is not null
        and push_attempted_at is null
      order by created_at
      for update skip locked
    loop
      select r.status_code, r.timed_out, r.error_msg
        into v_status, v_timed_out, v_http_error
      from net._http_response r
      where r.id = v_row.request_id
      order by r.created desc
      limit 1;
      if not found then
        continue;
      end if;

      if coalesce(v_timed_out, false) then
        if v_row.attempt_count > 0 and v_row.next_attempt_at is not null then
          update public.push_dispatches
            set request_id = null,
                last_error = 'send-push timed out'
            where dedupe_key = v_row.dedupe_key
              and dead_at is null;
        else
          perform private.fail_push_attempt(v_row.dedupe_key, v_row.attempt_count + 1, 'send-push timed out', null, false);
        end if;
      elsif v_status >= 400 and v_status < 500 and v_status not in (408, 429) then
        perform private.fail_push_attempt(
          v_row.dedupe_key,
          greatest(v_row.attempt_count, 1),
          'send-push HTTP ' || v_status::text,
          null,
          true
        );
      elsif v_status >= 200 and v_status < 300 then
        if v_row.attempt_count = 0
           and v_row.push_attempted_at is null
           and v_row.not_before is not null
           and v_row.not_before <= now() then
          update public.push_dispatches
            set attempt_count = 1,
                next_attempt_at = now() + interval '1 minute',
                request_id = null
            where dedupe_key = v_row.dedupe_key
              and dead_at is null;
        else
          update public.push_dispatches
            set request_id = null
            where dedupe_key = v_row.dedupe_key
              and dead_at is null;
        end if;
      elsif v_row.attempt_count > 0 and v_row.next_attempt_at is not null then
        update public.push_dispatches
          set request_id = null,
              last_error = left(coalesce(nullif(btrim(v_http_error), ''), 'send-push HTTP ' || coalesce(v_status::text, 'none')), 500)
          where dedupe_key = v_row.dedupe_key
            and dead_at is null;
      else
        perform private.fail_push_attempt(
          v_row.dedupe_key,
          v_row.attempt_count + 1,
          coalesce(nullif(btrim(v_http_error), ''), 'send-push HTTP ' || coalesce(v_status::text, 'none')),
          null,
          false
        );
      end if;
    end loop;

    for v_row in
      select *
      from public.push_dispatches
      where dead_at is null
        and delivered_at is null
        and push_attempted_at is null
        and request_id is null
        and (
          (next_attempt_at is not null and next_attempt_at <= now())
          or (
            not_before is not null
            and not_before <= now()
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
        v_next := v_row.attempt_count + 1;
        if v_id is null then
          perform private.fail_push_attempt(v_row.dedupe_key, v_next, 'push target is not configured', null, false);
        elsif v_next >= 5 then
          perform private.fail_push_attempt(v_row.dedupe_key, v_next, 'push was not accepted after 5 attempts', null, true);
        else
          -- Count the post and wait out the backoff. A released quiet-hours
          -- row is not eligible again on the next minute.
          update public.push_dispatches
            set request_id = v_id,
                attempt_count = v_next,
                next_attempt_at = now() + (interval '1 minute' * power(2, greatest(v_next - 1, 0)))
            where dedupe_key = v_row.dedupe_key;
          v_count := v_count + 1;
        end if;
      exception
        when others then
          v_state := sqlstate;
          v_msg := left(sqlerrm, 500);
          perform private.fail_push_attempt(v_row.dedupe_key, v_row.attempt_count + 1, v_msg, v_state, false);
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
revoke all on function public.flush_queued_pushes() from public, anon, authenticated;
revoke all on function public.raise_if_push_dead() from public, anon, authenticated;
revoke all on function public.dispatch_push(uuid, text, text, jsonb, text, text) from public, anon, authenticated;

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

revoke all on function public.enqueue_laundry_status_push() from public, anon, authenticated;
revoke all on function public.enqueue_retail_status_push() from public, anon, authenticated;
revoke all on function public.enqueue_stop_assignment_push() from public, anon, authenticated;

do $$
declare
  v_job record;
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    return;
  end if;
  -- Hosted flush-push-queue is */15. Remove every row with that name, then
  -- schedule the one every-minute job. cron.schedule would otherwise add a second.
  for v_job in
    select jobid from cron.job where jobname = 'flush-push-queue'
  loop
    perform cron.unschedule(v_job.jobid);
  end loop;
  for v_job in
    select jobid from cron.job where jobname = 'push-dead-letters'
  loop
    perform cron.unschedule(v_job.jobid);
  end loop;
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
