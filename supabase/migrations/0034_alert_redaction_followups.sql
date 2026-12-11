-- 0026, 0030, and 0031 are frozen. 0032 is #36. 0033 is #45.
-- A candidate card is a run of 13-19 digits with spaces, dots, or dashes
-- between them. Separators are stripped, then the Luhn check decides.
-- A spaced international number that runs past 15 digits keeps the leading
-- E.164 prefix (groups of 1-9, 15 digits max) and leaves the rest.

create or replace function private.redact_card_runs(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_in text := coalesce(p_text, '');
  v_out text := '';
  v_len integer := pg_catalog.length(v_in);
  i integer := 1;
  j integer;
  k integer;
  v_ch text;
  v_prev text;
  v_digits text;
  v_group text;
  v_best integer;
begin
  while i <= v_len loop
    v_ch := pg_catalog.substr(v_in, i, 1);
    v_prev := case when i = 1 then '' else pg_catalog.substr(v_in, i - 1, 1) end;
    if v_ch ~ '[0-9]' and v_prev !~ '[0-9]' then
      j := i;
      v_digits := '';
      v_best := i;
      loop
        exit when j > v_len or pg_catalog.substr(v_in, j, 1) !~ '[0-9]';
        v_group := '';
        while j <= v_len and pg_catalog.substr(v_in, j, 1) ~ '[0-9]' loop
          v_group := v_group || pg_catalog.substr(v_in, j, 1);
          j := j + 1;
        end loop;
        v_digits := v_digits || v_group;
        v_best := j;
        k := j;
        while k <= v_len and pg_catalog.substr(v_in, k, 1) ~ '[\s.-]' loop
          k := k + 1;
        end loop;
        exit when k = j or k > v_len or pg_catalog.substr(v_in, k, 1) !~ '[0-9]';
        j := k;
      end loop;
      if pg_catalog.length(v_digits) between 13 and 19 and private.card_luhn_ok(v_digits) then
        v_out := v_out || '[card]';
      else
        v_out := v_out || pg_catalog.substr(v_in, i, v_best - i);
      end if;
      i := v_best;
      continue;
    end if;
    v_out := v_out || v_ch;
    i := i + 1;
  end loop;
  return v_out;
end;
$$;

-- Leading E.164 prefix: groups of 1-9 digits, at least 8 and at most 15.
-- Returns null when the text is not a spaced international number.
create or replace function private.international_phone_prefix(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_body text;
  v_len integer;
  i integer := 1;
  v_group_len integer;
  v_group_start integer;
  v_digits integer := 0;
  v_end integer := 0;
  v_saw boolean := false;
begin
  if p_text is null or pg_catalog.left(p_text, 1) is distinct from '+' or p_text !~ '[\s.-]' then
    return null;
  end if;
  if pg_catalog.substr(p_text, 2, 1) !~ '[1-9]' then
    return null;
  end if;
  v_body := pg_catalog.substr(p_text, 2);
  v_len := pg_catalog.length(v_body);
  while i <= v_len loop
    if pg_catalog.substr(v_body, i, 1) !~ '[0-9]' then
      exit;
    end if;
    v_group_start := i;
    while i <= v_len and pg_catalog.substr(v_body, i, 1) ~ '[0-9]' loop
      i := i + 1;
    end loop;
    v_group_len := i - v_group_start;
    if v_group_len < 1 or v_group_len > 9 or v_digits + v_group_len > 15 then
      exit;
    end if;
    v_digits := v_digits + v_group_len;
    v_end := i;
    if i > v_len then
      exit;
    end if;
    if pg_catalog.substr(v_body, i, 1) !~ '[\s.-]' then
      exit;
    end if;
    while i <= v_len and pg_catalog.substr(v_body, i, 1) ~ '[\s.-]' loop
      i := i + 1;
    end loop;
    v_saw := true;
    if i > v_len or pg_catalog.substr(v_body, i, 1) !~ '[0-9]' then
      exit;
    end if;
  end loop;
  if v_digits < 8 or not v_saw then
    return null;
  end if;
  return pg_catalog.substr(p_text, 1, v_end);
end;
$$;

create or replace function private.redact_spaced_phones(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_in text := coalesce(p_text, '');
  v_out text := '';
  v_len integer := pg_catalog.length(v_in);
  i integer := 1;
  j integer;
  v_ch text;
  v_prefix text;
begin
  while i <= v_len loop
    v_ch := pg_catalog.substr(v_in, i, 1);
    if v_ch = '+' and i < v_len and pg_catalog.substr(v_in, i + 1, 1) ~ '[1-9]' then
      j := i + 1;
      while j <= v_len and pg_catalog.substr(v_in, j, 1) ~ '[0-9\s.-]' loop
        j := j + 1;
      end loop;
      v_prefix := private.international_phone_prefix(pg_catalog.substr(v_in, i, j - i));
      if v_prefix is not null then
        v_out := v_out || '[phone]';
        i := i + pg_catalog.length(v_prefix);
        continue;
      end if;
    end if;
    v_out := v_out || v_ch;
    i := i + 1;
  end loop;
  return v_out;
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
begin
  v := pg_catalog.regexp_replace(v, '\mBearer\s+[A-Za-z0-9\-._~+/]+=*', 'Bearer [token]', 'gi');
  v := pg_catalog.regexp_replace(v, '\meyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\M', '[jwt]', 'g');
  v := pg_catalog.regexp_replace(v, '\m[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\M', '[email]', 'gi');
  v := pg_catalog.regexp_replace(v, '\m(?:sk|rk|pk)_(?:test|live)_[A-Za-z0-9]+\M', '[key]', 'gi');
  v := pg_catalog.regexp_replace(v, '\mwhsec_[A-Za-z0-9]+\M', '[key]', 'gi');
  v := pg_catalog.regexp_replace(v, '\m(?:seti|pi)_[A-Za-z0-9]+_secret_[A-Za-z0-9]+\M', '[secret]', 'gi');
  v := private.redact_card_runs(v);
  v := private.redact_spaced_phones(v);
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

revoke all on function private.redact_card_runs(text) from public, anon, authenticated;
revoke all on function private.international_phone_prefix(text) from public, anon, authenticated;
revoke all on function private.redact_spaced_phones(text) from public, anon, authenticated;
