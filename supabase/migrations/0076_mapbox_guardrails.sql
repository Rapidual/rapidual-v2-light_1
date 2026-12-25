-- 0075 must be applied first.
--
-- Cache repeated Mapbox Matrix results and count monthly Matrix elements.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- The cache key is coordinates. It does not store MAPBOX_SERVER_TOKEN.
-- When the monthly cap is reached, routing uses the fallback matrix.

create table if not exists public.routing_matrix_cache (
  cache_key      text primary key,
  ids            jsonb not null,
  duration_sec   jsonb not null,
  distance_m     jsonb not null,
  expires_at     timestamptz not null
);

comment on table public.routing_matrix_cache is
  'Cached Mapbox Matrix driving times and meters. cache_key is the coordinate list. No token is stored.';

create table if not exists public.routing_mapbox_usage (
  month            text primary key,
  matrix_elements  integer not null default 0 check (matrix_elements >= 0),
  matrix_calls     integer not null default 0 check (matrix_calls >= 0)
);

comment on table public.routing_mapbox_usage is
  'Mapbox Matrix elements claimed in one Pacific month. Routing falls back after the documented free-tier cap.';

alter table public.routing_matrix_cache enable row level security;
alter table public.routing_mapbox_usage enable row level security;

revoke all on table public.routing_matrix_cache from public, anon, authenticated;
revoke all on table public.routing_mapbox_usage from public, anon, authenticated;
grant select, insert, update, delete on table public.routing_matrix_cache to service_role;
grant select, insert, update, delete on table public.routing_mapbox_usage to service_role;

create or replace function public.claim_routing_matrix_elements(
  p_month text,
  p_elements integer,
  p_cap integer
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_used integer;
begin
  if p_month is null or p_elements is null or p_cap is null then
    return false;
  end if;
  if p_elements < 1 or p_cap < 1 or p_elements > p_cap then
    return false;
  end if;
  insert into public.routing_mapbox_usage (month, matrix_elements, matrix_calls)
  values (p_month, 0, 0)
  on conflict (month) do nothing;

  update public.routing_mapbox_usage
  set matrix_elements = matrix_elements + p_elements,
      matrix_calls = matrix_calls + 1
  where month = p_month
    and matrix_elements + p_elements <= p_cap
  returning matrix_elements into v_used;

  return v_used is not null;
end;
$$;

comment on function public.claim_routing_matrix_elements(text, integer, integer) is
  'Reserves Mapbox Matrix elements for the month. Returns false when the cap would be exceeded.';

revoke all on function public.claim_routing_matrix_elements(text, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_routing_matrix_elements(text, integer, integer) to service_role;
