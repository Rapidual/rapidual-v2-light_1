-- Alert sender. The health check still raises. This job only delivers the
-- external alert, then returns, so a failed send can be recorded without
-- rolling the row back. Destination is chosen by the edge function's env.

create table if not exists private.alert_sends (
  id bigint generated always as identity primary key,
  fingerprint text not null,
  destination text not null,
  sent_at timestamptz not null default pg_catalog.now()
);

alter table private.alert_sends enable row level security;
revoke all on table private.alert_sends from public, anon, authenticated;

create index if not exists alert_sends_fingerprint_idx
  on private.alert_sends (fingerprint, sent_at desc);

create table if not exists private.alert_dispatch (
  id int primary key check (id = 1),
  function_url text not null,
  request_id bigint,
  requested_at timestamptz
);

alter table private.alert_dispatch enable row level security;
revoke all on table private.alert_dispatch from public, anon, authenticated;

-- Re-applying this file deletes a still-blank seed and inserts it again.
-- A copy of the file that skips the insert cannot leave the old blank row
-- in place and look configured.
delete from private.alert_dispatch
where id = 1
  and function_url = ''
  and request_id is null;

insert into private.alert_dispatch (id, function_url)
values (1, '')
on conflict (id) do nothing;

-- 0013 owns private.backend_errors. This column is the alert-sender incident
-- clearing mark. A later successful send sets it and acknowledged_at together,
-- which is what check-backend-errors reads.
alter table private.backend_errors add column if not exists resolved_at timestamptz;

create table if not exists private.alert_claims (
  fingerprint text primary key,
  status text not null check (status in ('claimed', 'sent', 'failed')),
  claimed_at timestamptz not null default pg_catalog.now(),
  sent_at timestamptz,
  claim_nonce uuid
);

alter table private.alert_claims add column if not exists claim_nonce uuid;

alter table private.alert_claims enable row level security;
revoke all on table private.alert_claims from public, anon, authenticated;

create table if not exists private.alert_nonces (
  nonce text primary key,
  seen_at timestamptz not null default pg_catalog.now()
);

alter table private.alert_nonces enable row level security;
revoke all on table private.alert_nonces from public, anon, authenticated;

create table if not exists private.alert_heartbeats (
  id bigint generated always as identity primary key,
  at timestamptz not null default pg_catalog.now(),
  destination text not null,
  detail text not null
);

alter table private.alert_heartbeats enable row level security;
revoke all on table private.alert_heartbeats from public, anon, authenticated;

-- dispatch calls alert_fingerprint, so it has to go before the signature changes.
drop function if exists public.dispatch_backend_error_alerts();
drop function if exists public.alert_fingerprint(text, text, text);
drop function if exists public.alert_fingerprint(text, text);

-- p_generation is the reopen count (seen_count) for a stripe mismatch.
-- p_event_id is the Stripe event id. A different event with the same reason
-- pages inside the hour. Other sources pass '' for both.
create or replace function public.alert_fingerprint(
  p_source text,
  p_message text,
  p_generation text default '',
  p_event_id text default ''
)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(
    extensions.digest(
      convert_to(
        coalesce(p_source, '') || E'\n' || pg_catalog.left(coalesce(p_message, ''), 500)
          || E'\n' || coalesce(p_generation, '')
          || E'\n' || coalesce(p_event_id, ''),
        'utf8'
      ),
      'sha256'
    ),
    'hex'
  );
$$;

create or replace function public.alert_last_sent(p_fingerprint text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(sent_at)
  from private.alert_sends
  where fingerprint = p_fingerprint
    and sent_at > pg_catalog.now() - interval '60 minutes';
$$;

create or replace function public.record_alert_sent(p_fingerprint text, p_destination text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'alerts are service-role only' using errcode = '42501';
  end if;
  if p_fingerprint is null or pg_catalog.btrim(p_fingerprint) = '' then
    raise exception 'fingerprint is required' using errcode = '22023';
  end if;
  insert into private.alert_sends (fingerprint, destination)
  values (pg_catalog.left(p_fingerprint, 80), pg_catalog.left(coalesce(p_destination, 'none'), 20));
end;
$$;

drop function if exists public.note_backend_alert_failure(text);

-- A card is 13-19 digits that pass Luhn, contiguous or in groups of four.
-- A 13-digit epoch does not pass, so it stays. Keys need a word boundary,
-- so task_test_runner is not a Stripe key.
create or replace function private.card_luhn_ok(p_digits text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  i integer;
  n integer;
  v_sum integer := 0;
  v_alt boolean := false;
begin
  if p_digits is null or p_digits !~ '^[0-9]{13,19}$' then
    return false;
  end if;
  for i in reverse pg_catalog.length(p_digits)..1 loop
    n := pg_catalog.ascii(pg_catalog.substr(p_digits, i, 1)) - 48;
    if v_alt then
      n := n * 2;
      if n > 9 then
        n := n - 9;
      end if;
    end if;
    v_sum := v_sum + n;
    v_alt := not v_alt;
  end loop;
  return v_sum % 10 = 0;
end;
$$;

-- Shared send-time redaction. record_backend_error is not the only writer.
-- The dispatcher payload builder calls public.redact_alert_text, which is this.
-- Phones need a + prefix or separators. Bare digit runs are left alone.
create or replace function private.redact_text(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := coalesce(p_text, '');
  m text[];
begin
  v := pg_catalog.regexp_replace(v, '\mBearer\s+[A-Za-z0-9\-._~+/]+=*', 'Bearer [token]', 'gi');
  v := pg_catalog.regexp_replace(v, '\meyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\M', '[jwt]', 'g');
  v := pg_catalog.regexp_replace(v, '\m[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\M', '[email]', 'gi');
  v := pg_catalog.regexp_replace(v, '\m(?:sk|rk|pk)_(?:test|live)_[A-Za-z0-9]+\M', '[key]', 'gi');
  v := pg_catalog.regexp_replace(v, '\mwhsec_[A-Za-z0-9]+\M', '[key]', 'gi');
  v := pg_catalog.regexp_replace(v, '\m(?:seti|pi)_[A-Za-z0-9]+_secret_[A-Za-z0-9]+\M', '[secret]', 'gi');
  for m in
    select pg_catalog.regexp_matches(v, '\m(?:[0-9]{4}[ -]){3}[0-9]{4}\M', 'g')
  loop
    if private.card_luhn_ok(pg_catalog.regexp_replace(m[1], '[^0-9]', '', 'g')) then
      v := pg_catalog.replace(v, m[1], '[card]');
    end if;
  end loop;
  for m in
    select pg_catalog.regexp_matches(v, '\m[0-9]{13,19}\M', 'g')
  loop
    if private.card_luhn_ok(m[1]) then
      v := pg_catalog.replace(v, m[1], '[card]');
    end if;
  end loop;
  v := pg_catalog.regexp_replace(v, '\+[1-9][0-9]{0,2}(?:[\s.-]+[0-9]{2,4}){2,4}\M', '[phone]', 'g');
  v := pg_catalog.regexp_replace(v, '\+[1-9][0-9]{10,14}\M', '[phone]', 'g');
  v := pg_catalog.regexp_replace(v, '\([0-9]{3}\)[\s.-]*[0-9]{3}[\s.-][0-9]{4}\M', '[phone]', 'g');
  v := pg_catalog.regexp_replace(v, '\m[0-9]{3}[\s.-][0-9]{3}[\s.-][0-9]{4}\M', '[phone]', 'g');
  return v;
end;
$$;

create or replace function public.redact_alert_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select private.redact_text(p_text);
$$;

create or replace function public.alert_signing_secret()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where name = 'alert_signing_secret'
  limit 1;
$$;

-- Returns the claim nonce, or null when this caller did not win the lease.
drop function if exists public.claim_alert_send(text);
create or replace function public.claim_alert_send(p_fingerprint text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nonce uuid;
  n integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'alerts are service-role only' using errcode = '42501';
  end if;
  -- Unmarked claims expire after 2 minutes. A sent claim still blocks for 60.
  perform private.expire_alert_send_leases();
  delete from private.alert_claims
  where fingerprint = p_fingerprint
    and (status = 'failed' or claimed_at < pg_catalog.now() - interval '60 minutes');
  v_nonce := gen_random_uuid();
  insert into private.alert_claims (fingerprint, status, claim_nonce)
  values (pg_catalog.left(p_fingerprint, 80), 'claimed', v_nonce)
  on conflict (fingerprint) do nothing;
  get diagnostics n = row_count;
  if n <> 1 then
    return null;
  end if;
  return v_nonce::text;
end;
$$;

-- True only when this nonce still owns an unexpired claim. A lost or
-- re-claimed lease does not record a send.
drop function if exists public.mark_alert_claim(text, text);
create or replace function public.mark_alert_claim(p_fingerprint text, p_status text, p_nonce text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'alerts are service-role only' using errcode = '42501';
  end if;
  if p_status not in ('sent', 'failed') then
    raise exception 'invalid alert claim status' using errcode = '22023';
  end if;
  if p_nonce is null or p_nonce !~ '^[0-9a-fA-F-]{36}$' then
    return false;
  end if;
  update private.alert_claims
    set status = p_status,
        sent_at = case when p_status = 'sent' then pg_catalog.now() else sent_at end
    where fingerprint = p_fingerprint
      and status = 'claimed'
      and claim_nonce = p_nonce::uuid
      and claimed_at > pg_catalog.now() - interval '2 minutes';
  get diagnostics n = row_count;
  if n <> 1 then
    return false;
  end if;
  if p_status = 'sent' then
    perform public.record_alert_sent(p_fingerprint, 'sent');
    update private.backend_errors
      set resolved_at = pg_catalog.now(),
          acknowledged_at = coalesce(acknowledged_at, pg_catalog.now())
      where source = 'alert-sender'
        and acknowledged_at is null
        and resolved_at is null
        and context->>'fingerprint' = p_fingerprint
        and context->>'fingerprint' is distinct from 'alert-sender-flapping';
  end if;
  return true;
end;
$$;

create or replace function public.renew_alert_send_lease(p_fingerprint text, p_nonce text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'alerts are service-role only' using errcode = '42501';
  end if;
  if p_nonce is null or p_nonce !~ '^[0-9a-fA-F-]{36}$' then
    return false;
  end if;
  update private.alert_claims
    set claimed_at = pg_catalog.now()
    where fingerprint = p_fingerprint
      and status = 'claimed'
      and claim_nonce = p_nonce::uuid
      and claimed_at > pg_catalog.now() - interval '2 minutes';
  get diagnostics n = row_count;
  return n = 1;
end;
$$;

create or replace function public.claim_alert_nonce(p_nonce text, p_timestamp timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted text;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'alerts are service-role only' using errcode = '42501';
  end if;
  if p_nonce is null or pg_catalog.btrim(p_nonce) = '' then
    return false;
  end if;
  if p_timestamp is null or p_timestamp < pg_catalog.now() - interval '5 minutes'
     or p_timestamp > pg_catalog.now() + interval '1 minute' then
    return false;
  end if;
  delete from private.alert_nonces where seen_at < pg_catalog.now() - interval '10 minutes';
  insert into private.alert_nonces (nonce)
  values (pg_catalog.left(p_nonce, 80))
  on conflict (nonce) do nothing
  returning nonce into v_inserted;
  return v_inserted is not null;
end;
$$;

create or replace function public.record_alert_heartbeat(p_destination text, p_detail text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'alerts are service-role only' using errcode = '42501';
  end if;
  insert into private.alert_heartbeats (destination, detail)
  values (
    pg_catalog.left(coalesce(p_destination, 'none'), 20),
    pg_catalog.left(coalesce(p_detail, 'no destination is configured'), 200)
  );
end;
$$;

-- Three alert-sender rows in an hour, resolved or not, keep one open flap incident.
create or replace function private.note_alert_sender_flapping()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  select count(*)::integer into v_n
  from private.backend_errors
  where source = 'alert-sender'
    and at > pg_catalog.now() - interval '1 hour'
    and coalesce(context->>'fingerprint', '') is distinct from 'alert-sender-flapping';
  if v_n < 3 then
    return;
  end if;
  if exists (
    select 1 from private.backend_errors
    where source = 'alert-sender'
      and acknowledged_at is null
      and context->>'fingerprint' = 'alert-sender-flapping'
  ) then
    return;
  end if;
  perform public.record_backend_error(
    'alert-sender',
    'alert sender failed 3 times in an hour',
    null,
    pg_catalog.jsonb_build_object(
      'fingerprint', 'alert-sender-flapping',
      'count', v_n,
      'last_seen', pg_catalog.now()
    )
  );
end;
$$;

create or replace function private.alert_response_configured(p_content text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_content is null or pg_catalog.btrim(p_content) = '' then
    return false;
  end if;
  return (p_content::jsonb ->> 'configured') = 'true';
exception
  when others then
    return false;
end;
$$;

create or replace function public.note_backend_alert_failure(p_message text, p_fingerprint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_count integer;
  v_seen timestamptz;
  v_wait interval;
begin
  select id,
         coalesce((context->>'count')::integer, 1),
         coalesce((context->>'last_seen')::timestamptz, at)
    into v_id, v_count, v_seen
  from private.backend_errors
  where source = 'alert-sender'
    and acknowledged_at is null
    and context->>'fingerprint' = p_fingerprint
  order by id desc
  limit 1;
  if v_id is not null then
    v_wait := make_interval(mins => case when v_count < 4 then v_count * 15 else 60 end);
    if v_seen > pg_catalog.now() - v_wait then
      return;
    end if;
    update private.backend_errors
      set context = context || pg_catalog.jsonb_build_object(
        'count', v_count + 1,
        'last_seen', pg_catalog.now()
      )
      where id = v_id;
    perform private.note_alert_sender_flapping();
    return;
  end if;
  perform public.record_backend_error(
    'alert-sender',
    pg_catalog.left(coalesce(p_message, 'alert send failed'), 500),
    null,
    pg_catalog.jsonb_build_object(
      'fingerprint', pg_catalog.left(coalesce(p_fingerprint, ''), 80),
      'count', 1,
      'last_seen', pg_catalog.now()
    )
  );
  perform private.note_alert_sender_flapping();
end;
$$;

-- A claimed row that was never marked is a send that died. Two minutes is
-- longer than the 5 second fetch timeout. The 60-minute dedupe stays on
-- alert_sends and on sent claims.
create or replace function private.expire_alert_send_leases()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fp text;
begin
  for v_fp in
    select c.fingerprint
    from private.alert_claims c
    where c.status = 'claimed'
      and c.claimed_at < pg_catalog.now() - interval '2 minutes'
  loop
    perform public.note_backend_alert_failure(
      'alert send lease expired before it was marked',
      v_fp
    );
    delete from private.alert_claims
    where fingerprint = v_fp
      and status = 'claimed'
      and claimed_at < pg_catalog.now() - interval '2 minutes';
  end loop;
end;
$$;

-- Pages every un-alerted fingerprint. A missing seed or a failed post is
-- recorded and the function returns, so the health check can raise.
create or replace function public.dispatch_backend_error_alerts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_prev bigint;
  v_requested timestamptz;
  v_status integer;
  v_timed_out boolean;
  v_secret text;
  v_rows jsonb;
  v_body jsonb;
  v_signature text;
  v_request_id bigint;
  v_msg text;
  v_ts text;
  v_nonce text;
  v_after bigint := 0;
  v_page_max bigint;
  v_count integer := 0;
  v_fp text;
  v_content text;
  v_configured boolean := false;
begin
  perform private.expire_alert_send_leases();
  perform private.note_alert_sender_flapping();

  select d.function_url, d.request_id, d.requested_at
    into v_url, v_prev, v_requested
  from private.alert_dispatch d
  where d.id = 1;
  if v_url is null or pg_catalog.btrim(v_url) = '' then
    perform public.note_backend_alert_failure('alert_dispatch is not configured', 'alert-dispatch');
    return 0;
  end if;

  if v_prev is not null then
    select r.status_code, r.timed_out, r.content
      into v_status, v_timed_out, v_content
    from net._http_response r
    where r.id = v_prev
    order by r.created desc
    limit 1;
    v_configured := found and v_status = 200 and private.alert_response_configured(v_content);
    if found and (coalesce(v_timed_out, false) or v_status is null or v_status < 200 or v_status >= 300) then
      perform public.note_backend_alert_failure(
        'alert destination returned ' || coalesce(v_status::text, 'timeout'),
        'alert-dispatch'
      );
    elsif v_configured then
      update private.backend_errors
        set resolved_at = pg_catalog.now(),
            acknowledged_at = coalesce(acknowledged_at, pg_catalog.now())
        where source = 'alert-sender'
          and acknowledged_at is null
          and context->>'fingerprint' = 'alert-dispatch'
          and context->>'fingerprint' is distinct from 'alert-sender-flapping';
    elsif not found and v_requested is not null and v_requested <= pg_catalog.now() - interval '2 minutes' then
      perform public.note_backend_alert_failure('alert destination timed out', 'alert-dispatch');
    end if;
    update private.alert_dispatch set request_id = null, requested_at = null where id = 1;
  end if;

  v_secret := public.alert_signing_secret();
  if v_secret is null or pg_catalog.btrim(v_secret) = '' then
    perform public.note_backend_alert_failure('alert_signing_secret is not in vault', 'alert-dispatch');
    return 0;
  end if;

  loop
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', e.id,
      'source', public.redact_alert_text(e.source),
      'message', public.redact_alert_text(e.message),
      'fingerprint', e.fingerprint
    ) order by e.id), '[]'::jsonb), max(e.id)
    into v_rows, v_page_max
    from (
      select be.id, be.source, be.message,
        public.alert_fingerprint(
          be.source,
          be.message,
          case
            when be.source = 'stripe-webhook' then coalesce(to_jsonb(be) ->> 'seen_count', '')
            else ''
          end,
          case
            when be.source = 'stripe-webhook' then coalesce(be.stripe_event_id, '')
            else ''
          end
        ) as fingerprint
      from private.backend_errors be
      where be.acknowledged_at is null
        and source is distinct from 'alert-sender'
        and be.id > v_after
        and not exists (
          select 1 from private.alert_sends s
          where s.fingerprint = public.alert_fingerprint(
              be.source,
              be.message,
              case
                when be.source = 'stripe-webhook' then coalesce(to_jsonb(be) ->> 'seen_count', '')
                else ''
              end,
              case
                when be.source = 'stripe-webhook' then coalesce(be.stripe_event_id, '')
                else ''
              end
            )
            and s.sent_at > pg_catalog.now() - interval '60 minutes'
        )
      order by be.id
      limit 20
    ) e;
    if v_rows is null or v_rows = '[]'::jsonb then
      exit;
    end if;

    v_body := pg_catalog.jsonb_build_object('errors', v_rows);
    v_ts := floor(extract(epoch from pg_catalog.now()))::bigint::text;
    v_nonce := gen_random_uuid()::text;
    v_signature := encode(
      extensions.hmac(
        convert_to(v_ts || '.' || v_nonce || '.' || v_body::text, 'utf8'),
        convert_to(v_secret, 'utf8'),
        'sha256'
      ),
      'hex'
    );

    begin
      select net.http_post(
        url := v_url,
        body := v_body,
        headers := pg_catalog.jsonb_build_object(
          'Content-Type', 'application/json',
          'x-alert-timestamp', v_ts,
          'x-alert-nonce', v_nonce,
          'x-alert-signature', v_signature
        ),
        timeout_milliseconds := 5000
      ) into v_request_id;
      update private.alert_dispatch
        set request_id = v_request_id, requested_at = pg_catalog.now()
        where id = 1;
      v_count := v_count + pg_catalog.jsonb_array_length(v_rows);
    exception
      when others then
        v_msg := pg_catalog.left(sqlerrm, 500);
        for v_fp in
          select value->>'fingerprint' from pg_catalog.jsonb_array_elements(v_rows)
        loop
          perform public.note_backend_alert_failure(v_msg, v_fp);
        end loop;
        return v_count;
    end;
    v_after := v_page_max;
    exit when pg_catalog.jsonb_array_length(v_rows) < 20;
  end loop;
  return v_count;
end;
$$;

create or replace function private.close_alert_lease_on_ack()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.acknowledged_at is not null and old.acknowledged_at is null then
    delete from private.alert_claims
    where fingerprint = public.alert_fingerprint(
        new.source,
        new.message,
        case
          when new.source = 'stripe-webhook' then coalesce(pg_catalog.to_jsonb(new) ->> 'seen_count', '')
          else ''
        end,
        case
          when new.source = 'stripe-webhook' then coalesce(new.stripe_event_id, '')
          else ''
        end
      )
      or fingerprint = coalesce(new.context->>'fingerprint', '');
  end if;
  return new;
end;
$$;

drop trigger if exists backend_errors_close_alert_lease on private.backend_errors;
create trigger backend_errors_close_alert_lease
  after update of acknowledged_at on private.backend_errors
  for each row
  execute function private.close_alert_lease_on_ack();

revoke all on function private.redact_text(text) from public, anon, authenticated;
revoke all on function private.card_luhn_ok(text) from public, anon, authenticated;
revoke all on function private.expire_alert_send_leases() from public, anon, authenticated;
revoke all on function private.note_alert_sender_flapping() from public, anon, authenticated;
revoke all on function private.alert_response_configured(text) from public, anon, authenticated;
revoke all on function private.close_alert_lease_on_ack() from public, anon, authenticated;
revoke all on function public.alert_fingerprint(text, text, text, text) from public, anon, authenticated;
revoke all on function public.alert_last_sent(text) from public, anon, authenticated;
revoke all on function public.record_alert_sent(text, text) from public, anon, authenticated;
revoke all on function public.note_backend_alert_failure(text, text) from public, anon, authenticated;
revoke all on function public.dispatch_backend_error_alerts() from public, anon, authenticated;
revoke all on function public.redact_alert_text(text) from public, anon, authenticated;
revoke all on function public.alert_signing_secret() from public, anon, authenticated;
revoke all on function public.claim_alert_send(text) from public, anon, authenticated;
revoke all on function public.mark_alert_claim(text, text, text) from public, anon, authenticated;
revoke all on function public.renew_alert_send_lease(text, text) from public, anon, authenticated;
revoke all on function public.claim_alert_nonce(text, timestamptz) from public, anon, authenticated;
revoke all on function public.record_alert_heartbeat(text, text) from public, anon, authenticated;
grant execute on function public.alert_fingerprint(text, text, text, text) to service_role;
grant execute on function public.alert_last_sent(text) to service_role;
grant execute on function public.record_alert_sent(text, text) to service_role;
grant execute on function public.dispatch_backend_error_alerts() to service_role;
grant execute on function public.note_backend_alert_failure(text, text) to service_role;
grant execute on function public.claim_alert_send(text) to service_role;
grant execute on function public.mark_alert_claim(text, text, text) to service_role;
grant execute on function public.renew_alert_send_lease(text, text) to service_role;
grant execute on function public.claim_alert_nonce(text, timestamptz) to service_role;
grant execute on function public.record_alert_heartbeat(text, text) to service_role;
grant execute on function public.alert_signing_secret() to service_role;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('dispatch-backend-alerts');
    exception when others then
      null;
    end;
    perform cron.schedule(
      'dispatch-backend-alerts',
      '*/5 * * * *',
      'select public.dispatch_backend_error_alerts()'
    );
  end if;
end $$;
