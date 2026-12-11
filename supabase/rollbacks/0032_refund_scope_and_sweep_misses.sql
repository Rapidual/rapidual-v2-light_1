-- Restores the 0018 refund note and give-up. Does not drop private.backend_errors.

drop function if exists public.note_sweep_skipped_give_up(jsonb);
drop function if exists public.note_refund_retrieve_failure(text, text, text);
drop function if exists public.note_canceled_retail_refund(text, text, text, text, text, integer, integer, boolean, timestamptz);
drop function if exists public.note_canceled_retail_refund(text, text, text, text, text, integer, integer, boolean);

create or replace function public.note_canceled_retail_refund(
  p_intent text,
  p_refund_id text,
  p_status text,
  p_detail text default null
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
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'abandoned cart sweep is service-role only' using errcode = '42501';
  end if;
  if v_intent = '' or v_status not in ('pending', 'succeeded', 'failed') then
    raise exception 'refund status requires an intent and a known status' using errcode = '22023';
  end if;

  update private.backend_errors
    set refund_status = v_status,
        refund_id = coalesce(v_refund, refund_id),
        context = coalesce(context, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
          'refund_status', v_status,
          'refund_id', coalesce(v_refund, refund_id)
        )),
        acknowledged_at = case
          when v_status = 'succeeded' and coalesce(v_refund, refund_id) is not null then coalesce(acknowledged_at, now())
          when v_status = 'failed' then null
          else acknowledged_at
        end,
        ack_note = case
          when v_status = 'succeeded' and coalesce(v_refund, refund_id) is not null
            then 'auto: refund succeeded ' || coalesce(v_refund, refund_id)
          else ack_note
        end
    where intent_id = v_intent
      and source = 'stripe-webhook'
      and kind = 'cart';

  if v_status = 'failed' and not exists (
    select 1 from private.backend_errors
    where intent_id = v_intent
      and source = 'stripe-webhook'
      and message = 'canceled retail refund failed'
      and acknowledged_at is null
  ) then
    insert into private.backend_errors (
      source, message, intent_id, kind, context, refund_status, refund_id
    ) values (
      'stripe-webhook',
      'canceled retail refund failed',
      v_intent,
      'cart',
      jsonb_strip_nulls(jsonb_build_object(
        'refund_status', 'failed',
        'refund_id', v_refund,
        'detail', v_detail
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
  v_attempts integer;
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
        sweep_attempts = sweep_attempts + 1,
        next_sweep_at = now() + (interval '15 minutes' * power(2, least(sweep_attempts, 6)))
    where id = p_order
      and status = 'pending_payment'
      and stripe_payment_intent_id = v_intent
    returning sweep_attempts, unknown_since into v_attempts, v_since;

  if not found then
    return false;
  end if;

  if v_attempts >= 6 and v_since <= now() - interval '2 hours' then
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
    set unknown_since = null
    where id = p_order
      and status = 'pending_payment';
end;
$$;

revoke all on function public.note_canceled_retail_refund(text, text, text, text) from public, anon, authenticated;
grant execute on function public.note_canceled_retail_refund(text, text, text, text) to service_role;

alter table public.retail_orders drop column if exists unknown_miss_count;
alter table private.backend_errors drop column if exists human_ack_note;
