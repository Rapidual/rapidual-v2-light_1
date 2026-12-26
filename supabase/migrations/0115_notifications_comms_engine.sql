-- Customer notifications and live communications. Off until comms_engine.enabled is true.
--
-- Main ends at 0111. Open pull requests hold 0112 through 0114. This file is 0115.
--
-- While the switch is off, existing send-push and inbox paths stay unchanged.
-- Outbox rows can still be written; the dispatcher does not send them.
--
-- Quiet hours are 8:00 AM to 8:00 PM America/Los_Angeles for check-ins.
-- In-flight delivery alerts may send outside that window when the customer opted in.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0115_notifications_comms_engine.sql

insert into public.app_settings (key, value) values
  ('comms_engine', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.comms_engine()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'comms_engine'), false);
$$;

revoke all on function public.comms_engine() from public, anon;
grant execute on function public.comms_engine() to authenticated, service_role;

create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  push_enabled boolean not null default true,
  sms_enabled boolean not null default false,
  email_enabled boolean not null default true,
  in_flight_alerts boolean not null default true,
  updated_at timestamptz not null default now()
);
comment on table public.notification_preferences is 'Per-channel customer notification choices. No row means the defaults.';

create table if not exists public.notification_device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token text not null check (length(token) between 8 and 512),
  platform text not null default 'ios' check (platform in ('ios', 'android', 'web')),
  active boolean not null default true,
  deactivated_at timestamptz,
  deactivation_reason text check (deactivation_reason is null or length(deactivation_reason) <= 80),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (token)
);
create index if not exists notification_device_tokens_user_active
  on public.notification_device_tokens (user_id)
  where active;
comment on table public.notification_device_tokens is 'APNs and other device tokens for the comms engine. Unregistered tokens are deactivated.';

create table if not exists public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique check (length(idempotency_key) between 8 and 200),
  order_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  milestone text not null check (milestone in (
    'pickup_en_route', 'driver_arriving_soon', 'bags_picked_up', 'bags_scanned_washhq',
    'washhq_washing_folding', 'out_for_delivery', 'delivered_with_pod',
    'retail_item_substitution', 'post_delivery_48h_check'
  )),
  channel text not null check (channel in ('push', 'sms', 'email')),
  status text not null default 'pending' check (status in (
    'pending', 'sending', 'sent', 'deferred', 'skipped', 'failed', 'dead'
  )),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default now(),
  leased_until timestamptz,
  provider_message_id text,
  error_code text,
  facts jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists notification_outbox_due
  on public.notification_outbox (next_attempt_at)
  where status in ('pending', 'deferred', 'failed');
create index if not exists notification_outbox_provider
  on public.notification_outbox (provider_message_id)
  where provider_message_id is not null;
comment on table public.notification_outbox is 'Idempotent send queue. One row per order, milestone, and channel.';

create table if not exists public.notification_delivery_events (
  id uuid primary key default gen_random_uuid(),
  outbox_id uuid references public.notification_outbox (id) on delete set null,
  provider text not null check (provider in ('apns', 'twilio', 'resend')),
  provider_message_id text not null,
  event_type text not null check (event_type in (
    'queued', 'sent', 'delivered', 'failed', 'bounced', 'unsubscribed', 'complained'
  )),
  error_code text,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);
create index if not exists notification_delivery_events_provider
  on public.notification_delivery_events (provider, provider_message_id, received_at desc);
comment on table public.notification_delivery_events is 'Provider delivery receipts, bounces, and opt-outs.';

alter table public.notification_preferences enable row level security;
alter table public.notification_device_tokens enable row level security;
alter table public.notification_outbox enable row level security;
alter table public.notification_delivery_events enable row level security;

revoke all on table public.notification_preferences from public, anon, authenticated;
revoke all on table public.notification_device_tokens from public, anon, authenticated;
revoke all on table public.notification_outbox from public, anon, authenticated;
revoke all on table public.notification_delivery_events from public, anon, authenticated;

grant select, insert, update on table public.notification_preferences to authenticated;
grant select, insert, update on table public.notification_device_tokens to authenticated;
grant all on table public.notification_preferences to service_role;
grant all on table public.notification_device_tokens to service_role;
grant all on table public.notification_outbox to service_role;
grant all on table public.notification_delivery_events to service_role;

drop policy if exists "own notification preferences" on public.notification_preferences;
create policy "own notification preferences" on public.notification_preferences
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "add own notification preferences" on public.notification_preferences;
create policy "add own notification preferences" on public.notification_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "change own notification preferences" on public.notification_preferences;
create policy "change own notification preferences" on public.notification_preferences
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own device tokens" on public.notification_device_tokens;
create policy "own device tokens" on public.notification_device_tokens
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "add own device tokens" on public.notification_device_tokens;
create policy "add own device tokens" on public.notification_device_tokens
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "change own device tokens" on public.notification_device_tokens;
create policy "change own device tokens" on public.notification_device_tokens
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function public.enqueue_customer_notification(
  p_user uuid,
  p_order uuid,
  p_milestone text,
  p_channel text,
  p_facts jsonb default '{}'::jsonb,
  p_not_before timestamptz default now()
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_id uuid;
begin
  if p_user is null or p_order is null then
    raise exception 'notification needs a customer and an order' using errcode = '22023';
  end if;
  v_key := p_order::text || ':' || p_milestone || ':' || p_channel;
  insert into public.notification_outbox (
    idempotency_key, order_id, user_id, milestone, channel, facts, next_attempt_at
  ) values (
    v_key, p_order, p_user, p_milestone, p_channel, coalesce(p_facts, '{}'::jsonb), coalesce(p_not_before, now())
  )
  on conflict (idempotency_key) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.notification_outbox where idempotency_key = v_key;
  end if;
  return v_id;
end;
$$;

revoke all on function public.enqueue_customer_notification(uuid, uuid, text, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_customer_notification(uuid, uuid, text, text, jsonb, timestamptz) to service_role;

create or replace function public.enqueue_customer_milestone(
  p_user uuid,
  p_order uuid,
  p_milestone text,
  p_facts jsonb default '{}'::jsonb,
  p_not_before timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel text;
  v_count integer := 0;
  v_channels text[];
begin
  v_channels := case p_milestone
    when 'washhq_washing_folding' then array['push', 'email']
    else array['push', 'sms', 'email']
  end;
  foreach v_channel in array v_channels loop
    perform public.enqueue_customer_notification(p_user, p_order, p_milestone, v_channel, p_facts, p_not_before);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.enqueue_customer_milestone(uuid, uuid, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_customer_milestone(uuid, uuid, text, jsonb, timestamptz) to service_role;

create or replace function public.claim_notification_outbox(p_limit integer default 20)
returns setof public.notification_outbox
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  if not public.comms_engine() then
    return;
  end if;
  return query
  with picked as (
    select o.id
      from public.notification_outbox o
      where o.status in ('pending', 'deferred', 'failed')
        and o.next_attempt_at <= now()
        and (o.leased_until is null or o.leased_until <= now())
      order by o.next_attempt_at, o.created_at
      limit greatest(coalesce(p_limit, 20), 1)
      for update skip locked
  )
  update public.notification_outbox o
    set status = 'sending',
        leased_until = now() + interval '2 minutes',
        updated_at = now()
    from picked
    where o.id = picked.id
    returning o.*;
end;
$$;

revoke all on function public.claim_notification_outbox(integer) from public, anon, authenticated;
grant execute on function public.claim_notification_outbox(integer) to service_role;

create or replace function public.finish_notification_attempt(
  p_id uuid,
  p_status text,
  p_attempt_count integer,
  p_next_attempt_at timestamptz,
  p_provider_message_id text,
  p_error_code text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  update public.notification_outbox
    set status = p_status,
        attempt_count = greatest(coalesce(p_attempt_count, attempt_count), 0),
        next_attempt_at = coalesce(p_next_attempt_at, next_attempt_at),
        provider_message_id = coalesce(p_provider_message_id, provider_message_id),
        error_code = p_error_code,
        leased_until = null,
        updated_at = now()
    where id = p_id;
end;
$$;

revoke all on function public.finish_notification_attempt(uuid, text, integer, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.finish_notification_attempt(uuid, text, integer, timestamptz, text, text) to service_role;

create or replace function public.deactivate_notification_token(p_token text, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  update public.notification_device_tokens
    set active = false,
        deactivated_at = now(),
        deactivation_reason = left(coalesce(p_reason, 'invalid_token'), 80)
    where token = p_token and active;
end;
$$;

revoke all on function public.deactivate_notification_token(text, text) from public, anon, authenticated;
grant execute on function public.deactivate_notification_token(text, text) to service_role;

create or replace function public.record_notification_delivery(
  p_provider text,
  p_provider_message_id text,
  p_event_type text,
  p_error_code text default null,
  p_payload jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_outbox uuid;
  v_id uuid;
  v_user uuid;
begin
  perform private.server_only();
  select id, user_id into v_outbox, v_user
    from public.notification_outbox
    where provider_message_id = p_provider_message_id
    order by updated_at desc
    limit 1;
  insert into public.notification_delivery_events (
    outbox_id, provider, provider_message_id, event_type, error_code, payload
  ) values (
    v_outbox, p_provider, p_provider_message_id, p_event_type, p_error_code, coalesce(p_payload, '{}'::jsonb)
  ) returning id into v_id;

  if p_event_type in ('bounced', 'complained') and v_user is not null then
    insert into public.notification_preferences (user_id, email_enabled)
      values (v_user, false)
      on conflict (user_id) do update set email_enabled = false, updated_at = now();
  end if;
  if p_event_type = 'unsubscribed' and v_user is not null then
    insert into public.notification_preferences (user_id, sms_enabled)
      values (v_user, false)
      on conflict (user_id) do update set sms_enabled = false, updated_at = now();
  end if;
  return v_id;
end;
$$;

revoke all on function public.record_notification_delivery(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_notification_delivery(text, text, text, text, jsonb) to service_role;

create or replace function public.register_notification_device_token(p_token text, p_platform text default 'ios')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue' using errcode = '42501';
  end if;
  insert into public.notification_device_tokens (user_id, token, platform, active, last_seen_at, deactivated_at, deactivation_reason)
    values (auth.uid(), p_token, coalesce(p_platform, 'ios'), true, now(), null, null)
    on conflict (token) do update
      set user_id = auth.uid(),
          platform = excluded.platform,
          active = true,
          last_seen_at = now(),
          deactivated_at = null,
          deactivation_reason = null
    returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.register_notification_device_token(text, text) from public, anon;
grant execute on function public.register_notification_device_token(text, text) to authenticated, service_role;

-- Laundry stage changes enqueue milestone rows while the switch is on.
create or replace function private.enqueue_laundry_comms()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_milestone text;
  v_facts jsonb;
begin
  if not public.comms_engine() or new.user_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.stage is not distinct from old.stage then
    return new;
  end if;
  v_milestone := case new.stage
    when 'driver_enroute_pickup' then 'pickup_en_route'
    when 'picked_up' then 'bags_picked_up'
    when 'at_washhq' then 'bags_scanned_washhq'
    when 'washing' then 'washhq_washing_folding'
    when 'folding' then 'washhq_washing_folding'
    when 'driver_enroute_delivery' then 'out_for_delivery'
    when 'delivered' then 'delivered_with_pod'
    else null
  end;
  if v_milestone is null then
    return new;
  end if;
  v_facts := jsonb_build_object('orderId', new.id, 'bagCount', new.bag_count);
  perform public.enqueue_customer_milestone(new.user_id, new.id, v_milestone, v_facts, now());
  if new.stage = 'delivered' then
    perform public.enqueue_customer_milestone(
      new.user_id, new.id, 'post_delivery_48h_check', v_facts, now() + interval '48 hours'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists orders_comms_engine on public.orders;
create trigger orders_comms_engine
  after insert or update of stage on public.orders
  for each row execute function private.enqueue_laundry_comms();

create or replace function private.enqueue_retail_comms()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_milestone text;
begin
  if not public.comms_engine() or new.user_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  v_milestone := case new.status
    when 'out_for_delivery' then 'out_for_delivery'
    when 'delivered' then 'delivered_with_pod'
    else null
  end;
  if v_milestone is null then
    return new;
  end if;
  perform public.enqueue_customer_milestone(
    new.user_id, new.id, v_milestone, jsonb_build_object('orderId', new.id), now()
  );
  if new.status = 'delivered' then
    perform public.enqueue_customer_milestone(
      new.user_id, new.id, 'post_delivery_48h_check', jsonb_build_object('orderId', new.id), now() + interval '48 hours'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists retail_orders_comms_engine on public.retail_orders;
create trigger retail_orders_comms_engine
  after insert or update of status on public.retail_orders
  for each row execute function private.enqueue_retail_comms();

create or replace function public.comms_dispatch_tick()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_body jsonb;
begin
  if not public.comms_engine() then
    return 'off';
  end if;
  if not exists (
    select 1 from public.notification_outbox
      where status in ('pending', 'deferred', 'failed')
        and next_attempt_at <= now()
  ) then
    return 'nothing';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'comms_dispatch_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'comms_dispatch_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    perform public.record_open_backend_error('comms-dispatcher', 'A customer notification is waiting, but comms_dispatch_url or comms_dispatch_secret is not set');
    return 'not_configured';
  end if;
  v_body := jsonb_build_object('requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(
    url := v_url,
    body := v_body,
    timeout_milliseconds := 30000,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-job-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')
    )
  );
  return 'posted';
end;
$$;

revoke all on function public.comms_dispatch_tick() from public, anon, authenticated;
grant execute on function public.comms_dispatch_tick() to service_role;

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron is not installed. Customer notifications will not dispatch on their own.';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'comms-dispatch';
  perform cron.schedule('comms-dispatch', '* * * * *', 'select public.comms_dispatch_tick()');
end;
$$;
