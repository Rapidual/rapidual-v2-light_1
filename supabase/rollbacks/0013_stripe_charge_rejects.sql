-- Manual rollback for 0013_stripe_charge_rejects. Not applied by Supabase.
-- Leaves private.backend_errors, record_backend_error, redact_sensitive, and
-- raise_if_unacknowledged_backend_errors in place. 0016 and 0017 depend on
-- the table and the writer. This rollback removes only the mismatch objects:
-- record_stripe_mismatch, requeue_stripe_event, and the mismatch status.
-- Restores claim_stripe_event and the two-argument complete_stripe_event from 0008.
-- Rows already marked mismatch become failed so the old status check can return.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'check-backend-errors';
  end if;
exception
  when others then
    null;
end $$;

-- Leave private.backend_errors, record_backend_error, redact_sensitive, and
-- raise_if_unacknowledged_backend_errors. 0016 and 0017 depend on the table
-- and the writer. This rollback only removes the mismatch-specific objects.
drop function if exists public.requeue_stripe_event(text, text);
drop function if exists public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text, uuid);
drop function if exists public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text);
drop function if exists public.complete_stripe_event(text, uuid, text);

update public.stripe_events set status = 'failed' where status = 'mismatch';

alter table public.stripe_events drop constraint if exists stripe_events_status_check;
alter table public.stripe_events add constraint stripe_events_status_check
  check (status in ('processing', 'processed', 'failed'));

create or replace function public.claim_stripe_event(p_id text, p_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lease uuid := gen_random_uuid();
  v_inserted text;
  v_row public.stripe_events%rowtype;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'stripe events are service-role only' using errcode = '42501';
  end if;
  if p_id is null or btrim(p_id) = '' or p_type is null or btrim(p_type) = '' then
    raise exception 'stripe event id and type are required' using errcode = '22023';
  end if;

  insert into public.stripe_events (id, event_type, status, lease)
  values (p_id, p_type, 'processing', v_lease)
  on conflict (id) do nothing
  returning id into v_inserted;

  if v_inserted is not null then
    return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
  end if;

  select * into v_row
  from public.stripe_events
  where id = p_id
  for update;

  if not found then
    insert into public.stripe_events (id, event_type, status, lease)
    values (p_id, p_type, 'processing', v_lease);
    return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
  end if;

  if v_row.status = 'processed' then
    return jsonb_build_object('outcome', 'duplicate', 'lease', null);
  end if;

  if v_row.status = 'failed'
     or (v_row.status = 'processing' and v_row.updated_at < now() - interval '2 minutes')
  then
    update public.stripe_events
      set status = 'processing',
          lease = v_lease,
          event_type = p_type,
          updated_at = now()
      where id = p_id
        and lease = v_row.lease
        and status = v_row.status;
    if found then
      return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
    end if;
  end if;

  return jsonb_build_object('outcome', 'inflight', 'lease', null);
end;
$$;

create or replace function public.complete_stripe_event(p_id text, p_lease uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'stripe events are service-role only' using errcode = '42501';
  end if;
  update public.stripe_events
    set status = 'processed', updated_at = now()
    where id = p_id and lease = p_lease and status = 'processing';
  return found;
end;
$$;

revoke all on function public.claim_stripe_event(text, text) from public, anon, authenticated;
revoke all on function public.complete_stripe_event(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_stripe_event(text, text) to service_role;
grant execute on function public.complete_stripe_event(text, uuid) to service_role;
