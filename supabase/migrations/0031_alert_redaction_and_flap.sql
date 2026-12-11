-- 0026 is frozen. These replace its flap counter and its phone redaction.
-- 0030 is the info-row writer. 0027 is #45.

-- Count only alert-sender rows newer than the last acknowledged flap.
-- Rows that already produced an acked flap do not open another one.
create or replace function private.note_alert_sender_flapping()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
  v_floor timestamptz;
begin
  v_floor := pg_catalog.now() - interval '1 hour';
  select max(acknowledged_at)
    into v_floor
  from private.backend_errors
  where source = 'alert-sender'
    and context->>'fingerprint' = 'alert-sender-flapping'
    and acknowledged_at is not null
    and acknowledged_at > pg_catalog.now() - interval '1 hour';
  if v_floor is null then
    v_floor := pg_catalog.now() - interval '1 hour';
  end if;
  select count(*)::integer into v_n
  from private.backend_errors
  where source = 'alert-sender'
    and at > v_floor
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

-- A spaced international number is a leading + and groups of 1-9 digits,
-- at least 8 digits in total.
create or replace function private.spaced_international_phone(p_text text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_digits text;
begin
  if p_text is null or p_text !~ '[\s.-]' then
    return false;
  end if;
  v_digits := pg_catalog.regexp_replace(p_text, '[^0-9]', '', 'g');
  if pg_catalog.length(v_digits) < 8 or pg_catalog.length(v_digits) > 15 then
    return false;
  end if;
  if pg_catalog.regexp_replace(p_text, '^\+', '') ~ '[0-9]{10}' then
    return false;
  end if;
  return true;
end;
$$;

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
  for m in
    select pg_catalog.regexp_matches(v, '\+[1-9](?:[0-9]|[\s.-]){7,30}[0-9]', 'g')
  loop
    if private.spaced_international_phone(m[1]) then
      v := pg_catalog.replace(v, m[1], '[phone]');
    end if;
  end loop;
  v := pg_catalog.regexp_replace(v, '\+[1-9][0-9]{10,14}\M', '[phone]', 'g');
  v := pg_catalog.regexp_replace(v, '\([0-9]{3}\)[\s.-]*[0-9]{3}[\s.-][0-9]{4}\M', '[phone]', 'g');
  v := pg_catalog.regexp_replace(v, '\m[0-9]{3}[\s.-][0-9]{3}[\s.-][0-9]{4}\M', '[phone]', 'g');
  -- NANP: optional leading 1, then NXX NXX XXXX.
  -- 10-digit epoch seconds stay below 2[0-9]... only until 2033 (epoch seconds
  -- pass 2,000,000,000 in 2033 and would then match), so revisit before then.
  v := pg_catalog.regexp_replace(v, '\m1?[2-9][0-9]{2}[2-9][0-9]{6}\M', '[phone]', 'g');
  return v;
end;
$$;

revoke all on function private.spaced_international_phone(text) from public, anon, authenticated;
