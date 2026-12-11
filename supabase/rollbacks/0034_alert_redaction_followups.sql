-- Restores the 0031 redaction. 0031 stays applied.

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

drop function if exists private.redact_spaced_phones(text);
drop function if exists private.international_phone_prefix(text);
drop function if exists private.redact_card_runs(text);
drop function if exists private.redact_digit_chain(text);
drop function if exists private.card_iin(text);
drop function if exists private.alert_separator_class();
drop function if exists private.alert_separator_chars();
