-- "Suggest a store": what customers ask for, for the founder to act on.
--
-- One lead per store. A person counts once for each store, however often they
-- ask. The app never shows a suggestion to another customer, and a suggested
-- store never appears for sale because someone asked for it.

create table if not exists public.store_leads (
  -- The name with case, accents, and punctuation removed, so "Joe's" and "joes" are one store.
  key text primary key check (length(key) between 2 and 80),
  name text not null check (length(name) between 2 and 80),
  status text not null default 'new' check (status in ('new', 'contacted', 'signed', 'passed')),
  status_by uuid references auth.users (id) on delete set null,
  status_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.store_suggestions (
  id bigint generated always as identity primary key,
  key text not null references public.store_leads (key) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  area text check (length(area) <= 80),
  note text check (length(note) <= 300),
  created_at timestamptz not null default now(),
  unique (key, user_id)
);
create index if not exists store_suggestions_user on public.store_suggestions (user_id, created_at desc);
comment on table public.store_suggestions is 'Written only by suggest_store(). Deleted with the account.';

alter table public.store_leads enable row level security;
alter table public.store_suggestions enable row level security;
revoke all on table public.store_leads, public.store_suggestions from public, anon, authenticated;
grant all on table public.store_leads, public.store_suggestions to service_role;

create or replace function private.store_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  -- Apostrophes close up, "&" is "and", and anything else that isn't a letter or number is a space.
  select btrim(regexp_replace(
    regexp_replace(
      replace(pg_catalog.lower(translate(p_name, 'ÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÑÇáàâäãåéèêëíìîïóòôöõúùûüñç', 'AAAAAAEEEEIIIIOOOOOUUUUNCaaaaaaeeeeiiiiooooouuuunc')), '&', ' and '),
      '[''’`.]', '', 'g'),
    '[^a-z0-9]+', ' ', 'g'));
$$;
revoke all on function private.store_key(text) from public, anon, authenticated;

create or replace function public.suggest_store(p_name text, p_area text default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_key text := private.store_key(v_name);
begin
  if auth.uid() is null then
    raise exception 'Sign in to suggest a store' using errcode = '42501';
  end if;
  if length(v_name) not between 2 and 80 or length(v_key) < 2 then
    raise exception 'Enter the store''s name' using errcode = '22023', hint = 'name';
  end if;
  -- One person's turns, so ten taps can't pass the limit together.
  perform pg_advisory_xact_lock(hashtextextended('suggest_store:' || auth.uid()::text, 0));
  if not exists (select 1 from public.store_suggestions s where s.user_id = auth.uid() and s.key = v_key)
     and (select count(*) from public.store_suggestions s where s.user_id = auth.uid() and s.created_at > now() - interval '1 day') >= 10 then
    raise exception 'That is plenty for today' using errcode = 'P0001', hint = 'limit';
  end if;
  insert into public.store_leads (key, name) values (v_key, v_name) on conflict (key) do nothing;
  insert into public.store_suggestions (key, user_id, area, note)
  values (v_key, auth.uid(), nullif(left(btrim(coalesce(p_area, '')), 80), ''), nullif(left(btrim(coalesce(p_note, '')), 300), ''))
  on conflict (key, user_id) do update set area = coalesce(excluded.area, store_suggestions.area), note = coalesce(excluded.note, store_suggestions.note);
end;
$$;

/* Most asked for first. Nobody's name is in it. */
create or replace function public.store_requests(p_done boolean default false)
returns table (key text, name text, status text, people integer, areas text[], notes text[], last_asked timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can read store requests' using errcode = '42501';
  end if;
  return query
  select l.key, l.name, l.status, count(s.id)::integer,
    coalesce(array_agg(distinct s.area) filter (where s.area is not null), '{}'),
    coalesce((array_agg(s.note order by s.created_at desc) filter (where s.note is not null))[1:3], '{}'),
    coalesce(max(s.created_at), l.created_at)
  from public.store_leads l left join public.store_suggestions s on s.key = l.key
  where (l.status in ('signed', 'passed')) = coalesce(p_done, false)
  group by l.key
  order by count(s.id) desc, coalesce(max(s.created_at), l.created_at) desc
  limit 200;
end;
$$;

create or replace function public.set_store_request(p_key text, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change store requests' using errcode = '42501';
  end if;
  update public.store_leads set status = p_status, status_by = auth.uid(), status_at = now() where key = p_key;
  if not found then
    raise exception 'That store is gone' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.suggest_store(text, text, text) from public, anon;
revoke all on function public.store_requests(boolean) from public, anon;
revoke all on function public.set_store_request(text, text) from public, anon;
grant execute on function public.suggest_store(text, text, text) to authenticated;
grant execute on function public.store_requests(boolean) to authenticated;
grant execute on function public.set_store_request(text, text) to authenticated;
