-- Restores the 0026 flap counter and phone redaction. 0026 stays applied.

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

drop function if exists private.spaced_international_phone(text);
