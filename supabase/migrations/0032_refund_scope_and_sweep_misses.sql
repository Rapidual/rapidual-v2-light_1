-- 0018 is frozen by the QA re-gate. This file replaces the refund note and
-- the unknown-PaymentIntent give-up. It does not edit 0018.
--
-- A refund event acks only the auto-refund rows for our own refund id, and
-- only when that refund succeeded for the full captured amount. A miss counter
-- separate from sweep_attempts is what the give-up reads.

alter table public.retail_orders
  add column if not exists unknown_miss_count integer not null default 0;

comment on column public.retail_orders.unknown_miss_count is
  'Consecutive resource_missing retrieves. Transient sweep failures do not increment it.';

alter table private.backend_errors
  add column if not exists human_ack_note text;

comment on column private.backend_errors.human_ack_note is
  'A note a person wrote. An automatic refund ack does not replace it.';

drop function if exists public.note_canceled_retail_refund(text, text, text, text);
drop function if exists public.note_canceled_retail_refund(text, text, text, text, text, integer, integer, boolean);

create or replace function public.note_canceled_retail_refund(
  p_intent text,
  p_refund_id text,
  p_status text,
  p_detail text default null,
  p_kind text default 'cart',
  p_amount integer default null,
  p_captured integer default null,
  p_ours boolean default false,
  p_event_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := left(btrim(coalesce(p_intent, '')), 255);
  v_refund text := nullif(left(btrim(coalesce(p_refund_id, '')), 255), '');
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_detail text := nullif(left(btrim(coalesce(p_detail, '')), 300), '');
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_full boolean;
  v_message text;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if v_intent = '' or v_status not in ('pending', 'succeeded', 'failed') then
    raise exception 'refund status requires an intent and a known status' using errcode = '22023';
  end if;
  if v_kind not in ('bags', 'tip', 'cart') then
    v_kind := 'cart';
  end if;
  v_full := coalesce(p_ours, false)
    and v_status = 'succeeded'
    and v_refund is not null
    and p_amount is not null
    and p_captured is not null
    and p_amount = p_captured
    and p_amount > 0;
  v_message := case v_kind
    when 'bags' then 'canceled laundry refund failed'
    when 'tip' then 'canceled tip refund failed'
    else 'canceled retail refund failed'
  end;

  update private.backend_errors
    set refund_status = case
          when v_full
            and refund_id is not null
            and refund_id = v_refund
            and refund_status = 'failed'
            and p_event_at is not null
            and (
              nullif(context->>'failed_at', '') is null
              or p_event_at <= (context->>'failed_at')::timestamptz
            )
            then refund_status
          else v_status
        end,
        refund_id = coalesce(v_refund, refund_id),
        kind = v_kind,
        context = coalesce(context, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
          'refund_status', v_status,
          'refund_id', coalesce(v_refund, refund_id),
          'refund_amount_cents', p_amount,
          'captured_cents', p_captured,
          'failed_at', case
            when v_status = 'failed' and p_event_at is not null then
              case
                when nullif(context->>'failed_at', '') is null then p_event_at
                else greatest(p_event_at, (context->>'failed_at')::timestamptz)
              end
          end
        )),
        human_ack_note = case
          when v_full
            and human_ack_note is null
            and ack_note is not null
            and ack_note not like 'auto: refund succeeded%'
            then ack_note
          else human_ack_note
        end,
        acknowledged_at = case
          when v_full
            and refund_id is not null
            and refund_id = v_refund
            and refund_status = 'failed'
            and p_event_at is not null
            and (
              nullif(context->>'failed_at', '') is null
              or p_event_at <= (context->>'failed_at')::timestamptz
            )
            then acknowledged_at
          when v_full then coalesce(acknowledged_at, now())
          when v_status = 'failed' then null
          else acknowledged_at
        end,
        ack_note = case
          when v_status = 'failed' and ack_note like 'auto: refund succeeded%' then human_ack_note
          when v_full
            and refund_id is not null
            and refund_id = v_refund
            and refund_status = 'failed'
            and p_event_at is not null
            and (
              nullif(context->>'failed_at', '') is null
              or p_event_at <= (context->>'failed_at')::timestamptz
            )
            then ack_note
          when v_full and (ack_note is null or ack_note like 'auto: refund succeeded%')
            then 'auto: refund succeeded ' || v_refund
          else ack_note
        end
    where intent_id = v_intent
      and source = 'stripe-webhook'
      and (
        (v_refund is not null and refund_id = v_refund)
        or (
          coalesce(p_ours, false)
          and refund_id is null
          and kind is not distinct from v_kind
          and message = 'Retail order is canceled'
        )
        or (
          v_full
          and refund_id is null
          and message in (
            'canceled retail refund failed',
            'canceled laundry refund failed',
            'canceled tip refund failed'
          )
        )
      );

  if v_full then
    update private.backend_errors
      set acknowledged_at = coalesce(acknowledged_at, now()),
          ack_note = case
            when ack_note is null or ack_note like 'auto: refund succeeded%'
              then 'auto: refund succeeded ' || v_refund
            else ack_note
          end
      where acknowledged_at is null
        and source = 'stripe-webhook'
        and message in ('refund retrieve failed', 'refund payment retrieve failed')
        and (
          intent_id = v_intent
          or context->>'intent_id' = v_intent
        );
  end if;

  if v_status = 'failed' and not exists (
    select 1 from private.backend_errors
    where intent_id = v_intent
      and source = 'stripe-webhook'
      and message = v_message
      and (v_refund is null or refund_id is not distinct from v_refund)
      and acknowledged_at is null
  ) then
    insert into private.backend_errors (
      source, message, intent_id, kind, context, refund_status, refund_id
    ) values (
      'stripe-webhook',
      v_message,
      v_intent,
      v_kind,
      jsonb_strip_nulls(jsonb_build_object(
        'refund_status', 'failed',
        'refund_id', v_refund,
        'detail', v_detail,
        'failed_at', p_event_at
      )),
      'failed',
      v_refund
    );
  end if;
end;
$$;

create or replace function public.abandon_unknown_sweep_order(p_order uuid, p_intent text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := left(btrim(coalesce(p_intent, '')), 255);
  v_misses integer;
  v_since timestamptz;
  v_canceled boolean := false;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if v_intent = '' then
    return false;
  end if;

  update public.retail_orders
    set unknown_since = coalesce(unknown_since, now()),
        unknown_miss_count = unknown_miss_count + 1,
        next_sweep_at = now() + (interval '15 minutes' * power(2, least(unknown_miss_count, 6)))
    where id = p_order
      and status = 'pending_payment'
      and stripe_payment_intent_id = v_intent
    returning unknown_miss_count, unknown_since into v_misses, v_since;

  if not found then
    return false;
  end if;

  if v_misses >= 6 and v_since <= now() - interval '2 hours' then
    perform set_config('app.abandon_retail_order', 'on', true);
    update public.retail_orders
      set status = 'canceled'
      where id = p_order
        and status = 'pending_payment'
        and stripe_payment_intent_id = v_intent;
    v_canceled := found;
    perform set_config('app.abandon_retail_order', 'off', true);
    if v_canceled then
      update private.backend_errors
        set acknowledged_at = coalesce(acknowledged_at, now())
        where intent_id = v_intent
          and source = 'stripe-sweep-abandoned-carts'
          and acknowledged_at is null;
      if not exists (
        select 1 from private.backend_errors
        where intent_id = v_intent
          and source = 'stripe-sweep-abandoned-carts'
          and message = 'unknown payment intent canceled'
      ) then
        insert into private.backend_errors (source, message, intent_id, context, acknowledged_at)
        values (
          'stripe-sweep-abandoned-carts',
          'unknown payment intent canceled',
          v_intent,
          jsonb_build_object('level', 'info', 'state', 'resource_missing'),
          now()
        );
      end if;
    end if;
  end if;
  return v_canceled;
exception
  when others then
    perform set_config('app.abandon_retail_order', 'off', true);
    raise;
end;
$$;

create or replace function public.clear_unknown_sweep_streak(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  update public.retail_orders
    set unknown_since = null,
        unknown_miss_count = 0
    where id = p_order
      and status = 'pending_payment';
end;
$$;

create or replace function public.note_refund_retrieve_failure(
  p_intent text,
  p_refund text,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := left(btrim(coalesce(p_intent, '')), 255);
  v_refund text := nullif(left(btrim(coalesce(p_refund, '')), 255), '');
  v_message text := left(btrim(coalesce(p_message, '')), 500);
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if v_intent = '' or v_message = '' then
    raise exception 'retrieve failure requires an intent and a message' using errcode = '22023';
  end if;
  if exists (
    select 1 from private.backend_errors
    where source = 'stripe-webhook'
      and message = v_message
      and acknowledged_at is null
      and (
        intent_id = v_intent
        or context->>'intent_id' = v_intent
      )
  ) then
    return;
  end if;
  insert into private.backend_errors (source, message, intent_id, context, refund_id)
  values (
    'stripe-webhook',
    v_message,
    v_intent,
    jsonb_strip_nulls(jsonb_build_object('intent_id', v_intent, 'refund_id', v_refund)),
    v_refund
  );
end;
$$;

create or replace function public.note_sweep_skipped_give_up(p_context jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if exists (
    select 1 from private.backend_errors
    where source = 'stripe-sweep-abandoned-carts'
      and message = 'abandoned cart sweep skipped give-up'
      and acknowledged_at is null
  ) then
    return;
  end if;
  insert into private.backend_errors (source, message, context)
  values (
    'stripe-sweep-abandoned-carts',
    'abandoned cart sweep skipped give-up',
    coalesce(p_context, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.note_canceled_retail_refund(text, text, text, text, text, integer, integer, boolean, timestamptz) from public, anon, authenticated;
revoke all on function public.note_refund_retrieve_failure(text, text, text) from public, anon, authenticated;
revoke all on function public.note_sweep_skipped_give_up(jsonb) from public, anon, authenticated;
revoke all on function public.abandon_unknown_sweep_order(uuid, text) from public, anon, authenticated;
revoke all on function public.clear_unknown_sweep_streak(uuid) from public, anon, authenticated;
grant execute on function public.note_canceled_retail_refund(text, text, text, text, text, integer, integer, boolean, timestamptz) to service_role;
grant execute on function public.note_refund_retrieve_failure(text, text, text) to service_role;
grant execute on function public.note_sweep_skipped_give_up(jsonb) to service_role;
grant execute on function public.abandon_unknown_sweep_order(uuid, text) to service_role;
grant execute on function public.clear_unknown_sweep_streak(uuid) to service_role;
