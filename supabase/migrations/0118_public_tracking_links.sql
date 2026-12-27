-- Shareable live tracking links. Off until app_settings.public_tracking_links says so.
--
-- Main ends at 0117. This file is 0118.
--
-- Tokens are stored as SHA-256 hashes. The public page never reads these tables.
-- The public-tracking Edge Function uses the service role, checks the flag, and
-- returns a sanitized view-model. Customer phone, email, and street stay off that
-- payload unless the token was issued with address_scope = 'full'.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0118_public_tracking_links.sql

insert into public.app_settings (key, value) values
  ('public_tracking_links', '{"enabled": false, "ttl_days_after_delivery": 7, "ttl_days_before_delivery": 14}')
on conflict (key) do nothing;

create or replace function public.public_tracking_links_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'public_tracking_links'), false);
$$;
revoke all on function public.public_tracking_links_enabled() from public, anon;
grant execute on function public.public_tracking_links_enabled() to authenticated, service_role;

create table if not exists public.order_tracking_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  order_id uuid not null,
  order_kind text not null check (order_kind in ('laundry', 'retail', 'shop')),
  address_scope text not null default 'neighborhood' check (address_scope in ('neighborhood', 'full')),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  view_count integer not null default 0 check (view_count >= 0),
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists order_tracking_tokens_order on public.order_tracking_tokens (order_kind, order_id);
create index if not exists order_tracking_tokens_live on public.order_tracking_tokens (expires_at) where revoked_at is null;

create table if not exists public.tracking_link_feedback (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references public.order_tracking_tokens (id) on delete cascade,
  order_id uuid not null,
  rating integer not null check (rating between 1 and 5),
  tip_cents integer not null default 0 check (tip_cents = 0 or tip_cents between 50 and 20000),
  comment text check (comment is null or length(comment) between 1 and 500),
  support_requested boolean not null default false,
  created_at timestamptz not null default now(),
  unique (token_id)
);
create index if not exists tracking_link_feedback_order on public.tracking_link_feedback (order_id, created_at desc);

comment on table public.order_tracking_tokens is
  'Hashed public tracking tokens. The raw token is never stored. Revoke by setting revoked_at.';
comment on table public.tracking_link_feedback is
  'Rating, optional driver tip selection, and support escalation from a public tracking link. One row per token.';

alter table public.order_tracking_tokens enable row level security;
alter table public.tracking_link_feedback enable row level security;

revoke all on table public.order_tracking_tokens, public.tracking_link_feedback from public, anon, authenticated;
grant select, insert, update, delete on table public.order_tracking_tokens, public.tracking_link_feedback to service_role;

drop policy if exists "service role writes tracking tokens" on public.order_tracking_tokens;
create policy "service role writes tracking tokens" on public.order_tracking_tokens
  for all to service_role using (true) with check (true);

drop policy if exists "service role writes tracking feedback" on public.tracking_link_feedback;
create policy "service role writes tracking feedback" on public.tracking_link_feedback
  for all to service_role using (true) with check (true);

create table if not exists private.tracking_link_hits (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null,
  ip_hash text not null,
  kind text not null check (kind in ('get', 'post')),
  created_at timestamptz not null default now()
);
create index if not exists tracking_link_hits_window on private.tracking_link_hits (token_hash, kind, created_at desc);
alter table private.tracking_link_hits enable row level security;
revoke all on table private.tracking_link_hits from public, anon, authenticated;

create or replace function public.tracking_link_allow(p_token_hash text, p_ip_hash text, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer := case when p_kind = 'post' then 8 else 40 end;
  v_window interval := case when p_kind = 'post' then interval '1 hour' else interval '1 minute' end;
  v_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role only' using errcode = '42501';
  end if;
  if p_kind not in ('get', 'post') or p_token_hash is null or p_ip_hash is null then
    return false;
  end if;
  delete from private.tracking_link_hits where created_at < now() - interval '2 hours';
  select count(*) into v_count
    from private.tracking_link_hits
    where token_hash = p_token_hash and kind = p_kind and created_at > now() - v_window;
  if v_count >= v_limit then
    return false;
  end if;
  insert into private.tracking_link_hits (token_hash, ip_hash, kind) values (p_token_hash, left(p_ip_hash, 64), p_kind);
  return true;
end;
$$;
revoke all on function public.tracking_link_allow(text, text, text) from public, anon, authenticated;
grant execute on function public.tracking_link_allow(text, text, text) to service_role;

create or replace function public.issue_order_tracking_token(
  p_token_hash text,
  p_order_id uuid,
  p_order_kind text,
  p_expires_at timestamptz,
  p_address_scope text default 'neighborhood'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role only' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'token hash is required' using errcode = '22023';
  end if;
  if p_order_kind not in ('laundry', 'retail', 'shop') or p_order_id is null or p_expires_at is null then
    raise exception 'order is required' using errcode = '22023';
  end if;
  insert into public.order_tracking_tokens (token_hash, order_id, order_kind, expires_at, address_scope)
  values (p_token_hash, p_order_id, p_order_kind, p_expires_at, coalesce(p_address_scope, 'neighborhood'))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.issue_order_tracking_token(text, uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.issue_order_tracking_token(text, uuid, text, timestamptz, text) to service_role;

create or replace function public.revoke_order_tracking_token(p_token_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role only' using errcode = '42501';
  end if;
  update public.order_tracking_tokens
    set revoked_at = coalesce(revoked_at, now())
    where token_hash = p_token_hash;
  return found;
end;
$$;
revoke all on function public.revoke_order_tracking_token(text) from public, anon, authenticated;
grant execute on function public.revoke_order_tracking_token(text) to service_role;
