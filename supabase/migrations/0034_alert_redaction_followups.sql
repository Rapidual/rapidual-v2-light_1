-- 0026, 0030, and 0031 are frozen. 0032 is #36. 0033 is unused.
-- Inside a separator-joined run, the longest window of whole groups with
-- 13-19 digits that passes Luhn is redacted. Neighbouring groups stay.
-- A dot or dash in that window also requires a card IIN. The character on
-- each side of the run must not be a letter, digit, or underscore.
-- A spaced international number that runs past 15 digits keeps the leading
-- E.164 prefix (groups of 1-9, 15 digits max) and leaves the rest.

-- Explicit separators, shared with the edge redactAlertText. Not \s:
-- NBSP, narrow NBSP, and BOM differ between Postgres and JavaScript.
create or replace function private.alert_separator_chars()
returns text
language sql
immutable
set search_path = ''
as $$
  select chr(32) || chr(9) || chr(10) || chr(13) || chr(12) || chr(11)
    || chr(160) || chr(5760)
    || chr(8192) || chr(8193) || chr(8194) || chr(8195) || chr(8196)
    || chr(8197) || chr(8198) || chr(8199) || chr(8200) || chr(8201) || chr(8202)
    || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)
    || '.' || '-'
    || chr(8208) || chr(8209) || chr(8210) || chr(8211) || chr(8212) || chr(8213)
    || chr(8722)
$$;

create or replace function private.alert_separator_class()
returns text
language sql
immutable
set search_path = ''
as $$
  select '['
    || chr(32) || chr(9) || chr(10) || chr(13) || chr(12) || chr(11)
    || chr(160) || chr(5760)
    || chr(8192) || '-' || chr(8202)
    || chr(8232) || chr(8233) || chr(8239) || chr(8287) || chr(12288) || chr(65279)
    || '.'
    || chr(8208) || '-' || chr(8213)
    || chr(8722)
    || '-]'
$$;

create or replace function private.card_iin(p_digits text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_digits ~ '^4'
    or pg_catalog.substring(p_digits, 1, 2) in ('34', '37', '65', '30', '35', '36', '38', '39')
    or pg_catalog.substring(p_digits, 1, 2)::integer between 51 and 55
    or p_digits ~ '^6011'
    or pg_catalog.substring(p_digits, 1, 4)::integer between 2221 and 2720
$$;

create or replace function private.redact_digit_chain(p_chain text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_sep text := private.alert_separator_class();
  v_hard text := '[.' || chr(8208) || '-' || chr(8213) || chr(8722) || '-]';
  v_groups text[];
  v_gaps text[];
  v_seps text[] := array[]::text[];
  n integer;
  a integer;
  b integer;
  v_digits text;
  v_nonspace boolean;
  v_best_a integer := 0;
  v_best_b integer := 0;
  v_best_len integer := 0;
  v_len integer;
  v_left text := '';
  v_right text := '';
  v_piece text;
  v_count integer;
begin
  v_groups := pg_catalog.regexp_split_to_array(p_chain, v_sep || '+');
  n := coalesce(pg_catalog.array_length(v_groups, 1), 0);
  if n = 0 then
    return p_chain;
  end if;
  -- A long run of the same one-digit group has only seven distinct windows.
  if n >= 13 and pg_catalog.length(v_groups[1]) = 1
     and not exists (
       select 1 from pg_catalog.unnest(v_groups) as g(group_text)
       where g.group_text is distinct from v_groups[1]
     ) then
    v_nonspace := false;
    for v_len in 13..19 loop
      if private.card_luhn_ok(pg_catalog.repeat(v_groups[1], v_len)) then
        v_nonspace := true;
        exit;
      end if;
    end loop;
    if not v_nonspace then
      return p_chain;
    end if;
  end if;
  if n > 1 then
    v_gaps := pg_catalog.regexp_split_to_array(p_chain, '[0-9]+');
    for a in 1..n - 1 loop
      v_seps := v_seps || v_gaps[a + 1];
    end loop;
  end if;
  for a in 1..n loop
    v_digits := '';
    v_nonspace := false;
    for b in a..n loop
      if b > a and v_seps[b - 1] ~ v_hard then
        v_nonspace := true;
      end if;
      v_digits := v_digits || v_groups[b];
      v_len := pg_catalog.length(v_digits);
      exit when v_len > 19;
      if v_len >= 13 and v_len > v_best_len and private.card_luhn_ok(v_digits)
         and (not v_nonspace or private.card_iin(v_digits)) then
        v_best_len := v_len;
        v_best_a := a;
        v_best_b := b;
      end if;
    end loop;
  end loop;
  if v_best_len = 0 then
    return p_chain;
  end if;
  if v_best_a > 1 then
    v_count := 0;
    v_piece := '';
    for a in 1..v_best_a - 1 loop
      v_count := v_count + pg_catalog.length(v_groups[a]);
      v_piece := v_piece || v_groups[a];
      if a < v_best_a - 1 then
        v_piece := v_piece || v_seps[a];
      end if;
    end loop;
    v_left := case when v_count >= 13 then private.redact_digit_chain(v_piece) else v_piece end;
  end if;
  if v_best_b < n then
    v_count := 0;
    v_piece := '';
    for a in v_best_b + 1..n loop
      v_count := v_count + pg_catalog.length(v_groups[a]);
      if a > v_best_b + 1 then
        v_piece := v_piece || v_seps[a - 1];
      end if;
      v_piece := v_piece || v_groups[a];
    end loop;
    v_right := case when v_count >= 13 then private.redact_digit_chain(v_piece) else v_piece end;
  end if;
  return case when v_left <> '' then v_left || v_seps[v_best_a - 1] else '' end
    || '[card]'
    || case when v_right <> '' then v_seps[v_best_b] || v_right else '' end;
end;
$$;

create or replace function private.redact_card_runs(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_in text := coalesce(p_text, '');
  v_len integer := pg_catalog.length(v_in);
  v_sep text := private.alert_separator_class();
  v_pat text;
  v_pos integer := 1;
  v_at integer;
  v_match text;
  v_end integer;
  v_prev text;
  v_next text;
  v_parts text[] := array[]::text[];
begin
  if pg_catalog.regexp_instr(v_in, '[0-9](?:' || v_sep || '*[0-9]){12}') = 0 then
    return v_in;
  end if;
  v_pat := '[0-9]+(?:' || v_sep || '+[0-9]+)*';
  while v_pos <= v_len loop
    v_at := pg_catalog.regexp_instr(v_in, v_pat, v_pos);
    if v_at = 0 then
      v_parts := pg_catalog.array_append(v_parts, pg_catalog.substr(v_in, v_pos));
      exit;
    end if;
    if v_at > v_pos then
      v_parts := pg_catalog.array_append(v_parts, pg_catalog.substr(v_in, v_pos, v_at - v_pos));
    end if;
    v_match := pg_catalog.regexp_substr(v_in, v_pat, v_at);
    v_end := v_at + pg_catalog.length(v_match);
    v_prev := case when v_at <= 1 then '' else pg_catalog.substr(v_in, v_at - 1, 1) end;
    v_next := case when v_end > v_len then '' else pg_catalog.substr(v_in, v_end, 1) end;
    if v_prev ~ '[0-9A-Za-z_]' or v_next ~ '[0-9A-Za-z_]' or v_prev = '+' then
      v_parts := pg_catalog.array_append(v_parts, v_match);
    else
      v_parts := pg_catalog.array_append(v_parts, private.redact_digit_chain(v_match));
    end if;
    v_pos := v_end;
  end loop;
  return pg_catalog.array_to_string(v_parts, '');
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
  v_seps text := private.alert_separator_chars();
begin
  if p_text is null or pg_catalog.left(p_text, 1) is distinct from '+'
     or pg_catalog.translate(p_text, v_seps, '') = p_text then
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
    if pg_catalog.strpos(v_seps, pg_catalog.substr(v_body, i, 1)) = 0 then
      exit;
    end if;
    while i <= v_len and pg_catalog.strpos(v_seps, pg_catalog.substr(v_body, i, 1)) > 0 loop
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
  v_len integer := pg_catalog.length(v_in);
  v_pat text := '\+[1-9](?:' || private.alert_separator_class() || '*[0-9]){7}';
  v_pos integer := 1;
  v_at integer;
  v_prefix text;
  v_parts text[] := array[]::text[];
begin
  if pg_catalog.strpos(v_in, '+') = 0 or pg_catalog.regexp_instr(v_in, v_pat) = 0 then
    return v_in;
  end if;
  while v_pos <= v_len loop
    v_at := pg_catalog.regexp_instr(v_in, v_pat, v_pos);
    if v_at = 0 then
      v_parts := pg_catalog.array_append(v_parts, pg_catalog.substr(v_in, v_pos));
      exit;
    end if;
    if v_at > v_pos then
      v_parts := pg_catalog.array_append(v_parts, pg_catalog.substr(v_in, v_pos, v_at - v_pos));
    end if;
    v_prefix := private.international_phone_prefix(pg_catalog.substr(v_in, v_at, least(80, v_len - v_at + 1)));
    if v_prefix is null then
      v_parts := pg_catalog.array_append(v_parts, pg_catalog.substr(v_in, v_at, 1));
      v_pos := v_at + 1;
    else
      v_parts := pg_catalog.array_append(v_parts, '[phone]');
      v_pos := v_at + pg_catalog.length(v_prefix);
    end if;
  end loop;
  return pg_catalog.array_to_string(v_parts, '');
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
  v_sep text := private.alert_separator_class();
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
  v := pg_catalog.regexp_replace(v, '\([0-9]{3}\)' || v_sep || '*[0-9]{3}' || v_sep || '[0-9]{4}\M', '[phone]', 'g');
  v := pg_catalog.regexp_replace(v, '\m[0-9]{3}' || v_sep || '[0-9]{3}' || v_sep || '[0-9]{4}\M', '[phone]', 'g');
  -- NANP: optional leading 1, then NXX NXX XXXX.
  -- 10-digit epoch seconds stay below 2[0-9]... only until 2033 (epoch seconds
  -- pass 2,000,000,000 in 2033 and would then match), so revisit before then.
  v := pg_catalog.regexp_replace(v, '\m1?[2-9][0-9]{2}[2-9][0-9]{6}\M', '[phone]', 'g');
  return v;
end;
$$;

revoke all on function private.alert_separator_chars() from public, anon, authenticated;
revoke all on function private.alert_separator_class() from public, anon, authenticated;
revoke all on function private.card_iin(text) from public, anon, authenticated;
revoke all on function private.redact_digit_chain(text) from public, anon, authenticated;
revoke all on function private.redact_card_runs(text) from public, anon, authenticated;
revoke all on function private.international_phone_prefix(text) from public, anon, authenticated;
revoke all on function private.redact_spaced_phones(text) from public, anon, authenticated;
