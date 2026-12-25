-- Hold, capture, partial capture, and refund guardrails. Off until payment_lifecycle.enabled is true.
--
-- Main ends at 0093. Open pull requests hold 0094 through 0104. This file is 0105.
--
-- While the switch is off, existing capture, care, damage, and webhook paths are unchanged.
-- While it is on:
--   a capture cannot exceed the hold, and a smaller capture is recorded as partial;
--   a free rewash or a full refund is refused after 48 hours from the later of delivery and a rewash return;
--   a retried failed refund passes the same 48-hour and $100 checks;
--   damage coverage cannot pass $100 on one order;
--   a refund on an on-demand difference charge is recorded on that laundry order;
--   each of charge.refunded, refund.updated, refund.failed, and charge.refund.updated
--   is written once per Stripe event id.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0105_payment_lifecycle.sql

insert into public.app_settings (key, value) values
  ('payment_lifecycle', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.payment_lifecycle()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'payment_lifecycle'), false);
$$;

revoke all on function public.payment_lifecycle() from public, anon;
grant execute on function public.payment_lifecycle() to authenticated, service_role;

-- The later of this order's return and its rewash return. The 48-hour clock restarts when the rewash comes home.
create or replace function private.care_clock(p_order uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    private.home_at(p_order),
    private.home_at((select r.id from public.orders r where r.rewash_of = p_order))
  );
$$;

create or replace function public.care_window_open(p_home_at timestamptz, p_now timestamptz default now())
returns boolean
language sql
immutable
as $$
  select p_home_at is not null and p_now < p_home_at + interval '48 hours';
$$;

create or replace function public.damage_within_cap(p_already integer, p_next integer)
returns boolean
language sql
immutable
as $$
  select p_already is not null and p_next is not null and p_already >= 0 and p_next > 0 and p_already + p_next <= 10000;
$$;

create or replace function public.capture_within_hold(p_hold integer, p_capture integer)
returns boolean
language sql
immutable
as $$
  select p_hold is not null and p_capture is not null and p_hold > 0 and p_capture > 0 and p_capture <= p_hold;
$$;

revoke all on function public.care_window_open(timestamptz, timestamptz) from public, anon;
revoke all on function public.damage_within_cap(integer, integer) from public, anon;
revoke all on function public.capture_within_hold(integer, integer) from public, anon;
grant execute on function public.care_window_open(timestamptz, timestamptz) to service_role;
grant execute on function public.damage_within_cap(integer, integer) to service_role;
grant execute on function public.capture_within_hold(integer, integer) to service_role;

create table if not exists private.payment_lifecycle_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('hold', 'capture', 'partial_capture', 'release', 'refund', 'refund_webhook', 'care', 'damage')),
  order_id uuid,
  stripe_id text,
  stripe_event_id text,
  amount_cents integer,
  hold_cents integer,
  decision text not null check (decision in ('allowed', 'refused', 'recorded', 'duplicate')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists payment_lifecycle_events_stripe_event
  on private.payment_lifecycle_events (stripe_event_id)
  where stripe_event_id is not null;

comment on table private.payment_lifecycle_events is
  'Append-only decisions for holds, captures, refunds, the 48-hour care window, and the $100 damage cap. Written only while payment_lifecycle is on.';

revoke all on table private.payment_lifecycle_events from public, anon, authenticated;
grant select, insert on table private.payment_lifecycle_events to service_role;

create or replace function private.note_lifecycle(
  p_kind text,
  p_order uuid,
  p_stripe text,
  p_event text,
  p_amount integer,
  p_hold integer,
  p_decision text,
  p_detail jsonb
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into private.payment_lifecycle_events (
    kind, order_id, stripe_id, stripe_event_id, amount_cents, hold_cents, decision, detail
  ) values (
    p_kind, p_order, p_stripe, p_event, p_amount, p_hold, p_decision, coalesce(p_detail, '{}'::jsonb)
  );
end;
$$;

revoke all on function private.note_lifecycle(text, uuid, text, text, integer, integer, text, jsonb) from public, anon, authenticated;

create or replace function public.record_refund_webhook(p_event_id text, p_event_type text, p_stripe_id text, p_detail jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  if not public.payment_lifecycle() then
    return 'off';
  end if;
  if p_event_id is null or length(btrim(p_event_id)) = 0 then
    raise exception 'refund webhook needs an event id' using errcode = '22023';
  end if;
  if p_event_type not in ('charge.refunded', 'refund.updated', 'refund.failed', 'charge.refund.updated') then
    raise exception 'not a refund webhook' using errcode = '22023';
  end if;
  begin
    perform private.note_lifecycle(
      'refund_webhook', null, p_stripe_id, p_event_id, null, null, 'recorded',
      coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('event_type', p_event_type)
    );
  exception
    when unique_violation then
      return 'duplicate';
  end;
  return 'recorded';
end;
$$;

revoke all on function public.record_refund_webhook(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_refund_webhook(text, text, text, jsonb) to service_role;

create or replace function private.guard_care_claim()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_home timestamptz;
begin
  if not public.payment_lifecycle() then
    return new;
  end if;
  if new.wants in ('rewash', 'refund') then
    v_home := private.care_clock(new.order_id);
    if not public.care_window_open(v_home, now()) then
      perform private.note_lifecycle('care', new.order_id, null, null, null, null, 'refused', jsonb_build_object('wants', new.wants));
      raise exception 'A free rewash or a full refund is for the first 48 hours.' using errcode = 'P0001';
    end if;
    perform private.note_lifecycle('care', new.order_id, null, null, null, null, 'allowed', jsonb_build_object('wants', new.wants));
  end if;
  if new.wants = 'damage' and tg_op = 'UPDATE' and new.decided_cents is distinct from old.decided_cents then
    if not public.damage_within_cap(private.damage_paid(new.order_id), coalesce(new.decided_cents, 0)) then
      perform private.note_lifecycle('damage', new.order_id, null, null, new.decided_cents, null, 'refused', '{}'::jsonb);
      raise exception 'Damage is covered up to $100 an order' using errcode = 'P0001';
    end if;
    perform private.note_lifecycle('damage', new.order_id, null, null, new.decided_cents, null, 'allowed', '{}'::jsonb);
  end if;
  if new.wants = 'damage' and new.by_hand_cents is not null and (tg_op = 'INSERT' or new.by_hand_cents is distinct from old.by_hand_cents) then
    if private.damage_paid(new.order_id) - (case when tg_op = 'UPDATE' then coalesce(old.by_hand_cents, 0) else 0 end) + new.by_hand_cents > 10000 then
      perform private.note_lifecycle('damage', new.order_id, null, null, new.by_hand_cents, null, 'refused', jsonb_build_object('by_hand', true));
      raise exception 'Damage is covered up to $100 an order' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists claims_payment_lifecycle on public.claims;
create trigger claims_payment_lifecycle
  before insert or update of wants, decided_cents, by_hand_cents on public.claims
  for each row execute function private.guard_care_claim();

create or replace function private.guard_damage_refund()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.payment_lifecycle() then
    return new;
  end if;
  if new.reason = 'damage' and not public.damage_within_cap(
    private.damage_paid(new.order_id),
    new.amount_cents
  ) then
    -- damage_paid already includes this row if the trigger is after insert. This trigger is before insert.
    perform private.note_lifecycle('damage', new.order_id, new.stripe_payment_intent_id, null, new.amount_cents, null, 'refused', '{}'::jsonb);
    raise exception 'Damage is covered up to $100 an order' using errcode = 'P0001';
  end if;
  if new.reason = 'quality' and not public.care_window_open(private.care_clock(new.order_id), now()) then
    perform private.note_lifecycle('care', new.order_id, new.stripe_payment_intent_id, null, new.amount_cents, null, 'refused', jsonb_build_object('reason', 'quality'));
    raise exception 'A free rewash or a full refund is for the first 48 hours.' using errcode = 'P0001';
  end if;
  if new.reason in ('damage', 'quality', 'bag_count') then
    perform private.note_lifecycle('refund', new.order_id, new.stripe_payment_intent_id, null, new.amount_cents, null, 'allowed', jsonb_build_object('reason', new.reason));
  end if;
  return new;
end;
$$;

drop trigger if exists order_refunds_payment_lifecycle on private.order_refunds;
create trigger order_refunds_payment_lifecycle
  before insert on private.order_refunds
  for each row execute function private.guard_damage_refund();

-- A retry reopens a failed refund. Failed cents are not in the cap, so the retry has to pass the same checks.
create or replace function private.guard_refund_retry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.payment_lifecycle() then
    return new;
  end if;
  if old.status = 'failed' and new.status = 'new' then
    if new.reason = 'damage' and not public.damage_within_cap(private.damage_paid(new.order_id), new.amount_cents) then
      raise exception 'Damage is covered up to $100 an order' using errcode = 'P0001';
    end if;
    if new.reason = 'quality' and not public.care_window_open(private.care_clock(new.order_id), now()) then
      raise exception 'A free rewash or a full refund is for the first 48 hours.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists order_refunds_payment_lifecycle_retry on private.order_refunds;
create trigger order_refunds_payment_lifecycle_retry
  before update of status on private.order_refunds
  for each row execute function private.guard_refund_retry();

create or replace function private.guard_job_capture()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order uuid;
  v_kind text;
begin
  if not public.payment_lifecycle() then
    return new;
  end if;
  if new.status = 'held' and (tg_op = 'INSERT' or old.status is distinct from 'held') then
    select order_id into v_order from public.jobs where id = new.job_id;
    perform private.note_lifecycle('hold', v_order, new.stripe_payment_intent_id, null, new.amount_cents, new.amount_cents, 'recorded', jsonb_build_object('charge', new.kind));
  end if;
  if new.status = 'captured' and (tg_op = 'INSERT' or old.status is distinct from 'captured') then
    if not public.capture_within_hold(new.amount_cents, new.captured_cents) then
      raise exception 'capture is outside the hold' using errcode = 'P0001';
    end if;
    select order_id into v_order from public.jobs where id = new.job_id;
    v_kind := case when new.captured_cents < new.amount_cents then 'partial_capture' else 'capture' end;
    perform private.note_lifecycle(v_kind, v_order, new.stripe_payment_intent_id, null, new.captured_cents, new.amount_cents, 'recorded', jsonb_build_object('charge', new.kind));
  end if;
  if new.status = 'released' and (tg_op = 'INSERT' or old.status is distinct from 'released') then
    select order_id into v_order from public.jobs where id = new.job_id;
    perform private.note_lifecycle('release', v_order, new.stripe_payment_intent_id, null, new.amount_cents, new.amount_cents, 'recorded', '{}'::jsonb);
  end if;
  return new;
end;
$$;

drop trigger if exists job_charges_payment_lifecycle on public.job_charges;
create trigger job_charges_payment_lifecycle
  before insert or update of status, captured_cents on public.job_charges
  for each row execute function private.guard_job_capture();

create or replace function private.guard_shop_capture()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
begin
  if not public.payment_lifecycle() then
    return new;
  end if;
  if new.status = 'held' and (tg_op = 'INSERT' or old.status is distinct from 'held') then
    perform private.note_lifecycle('hold', new.order_id, new.stripe_payment_intent_id, null, new.held_cents, new.held_cents, 'recorded', jsonb_build_object('order', 'shop'));
  end if;
  if new.status = 'captured' and (tg_op = 'INSERT' or old.status is distinct from 'captured') then
    if not public.capture_within_hold(new.held_cents, new.captured_cents) then
      raise exception 'capture is outside the hold' using errcode = 'P0001';
    end if;
    v_kind := case when new.captured_cents < new.held_cents then 'partial_capture' else 'capture' end;
    perform private.note_lifecycle(v_kind, new.order_id, new.stripe_payment_intent_id, null, new.captured_cents, new.held_cents, 'recorded', jsonb_build_object('order', 'shop'));
  end if;
  if new.status = 'released' and (tg_op = 'INSERT' or old.status is distinct from 'released') then
    perform private.note_lifecycle('release', new.order_id, new.stripe_payment_intent_id, null, new.held_cents, new.held_cents, 'recorded', jsonb_build_object('order', 'shop'));
  end if;
  return new;
end;
$$;

drop trigger if exists shop_payments_payment_lifecycle on private.shop_payments;
create trigger shop_payments_payment_lifecycle
  before insert or update of status, captured_cents on private.shop_payments
  for each row execute function private.guard_shop_capture();

create or replace function private.guard_shop_refund()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_captured integer;
  v_sent integer;
begin
  if not public.payment_lifecycle() then
    return new;
  end if;
  select captured_cents into v_captured from private.shop_payments where order_id = new.order_id;
  select coalesce(sum(cents), 0) into v_sent from private.shop_refunds where order_id = new.order_id and status <> 'failed';
  if v_captured is null or v_sent + new.cents > v_captured then
    perform private.note_lifecycle('refund', new.order_id, null, null, new.cents, v_captured, 'refused', jsonb_build_object('order', 'shop'));
    raise exception 'That refund is more than was captured' using errcode = 'P0001';
  end if;
  perform private.note_lifecycle('refund', new.order_id, null, null, new.cents, v_captured, 'allowed', jsonb_build_object('order', 'shop'));
  return new;
end;
$$;

drop trigger if exists shop_refunds_payment_lifecycle on private.shop_refunds;
create trigger shop_refunds_payment_lifecycle
  before insert on private.shop_refunds
  for each row execute function private.guard_shop_refund();

-- Cumulative Stripe refund per on-demand charge, so a difference-charge refund does not replace the hold's refund.
create table if not exists private.job_charge_refunds (
  stripe_payment_intent_id text primary key,
  order_id uuid not null references public.orders (id),
  amount_refunded integer not null check (amount_refunded >= 0),
  charge_amount integer not null check (charge_amount > 0)
);

revoke all on table private.job_charge_refunds from public, anon, authenticated;

-- Same recording as 0090 while the switch is off. While it is on, a refund whose
-- PaymentIntent is an on-demand hold or difference charge is written on that order,
-- and the order total is the sum of those charges' refunds.
create or replace function public.record_order_refund(
  p_intent text,
  p_amount_refunded integer,
  p_charge_amount integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := left(btrim(coalesce(p_intent, '')), 255);
  v_refunded integer := p_amount_refunded;
  v_charge integer := p_charge_amount;
  v_status text;
  v_laundry public.orders%rowtype;
  v_retail public.retail_orders%rowtype;
  v_shop public.shop_orders%rowtype;
  v_pay private.shop_payments%rowtype;
  v_next_payment text;
  v_paid_like boolean;
  v_job_order uuid;
  v_sum integer;
  v_charges integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'order refunds are service-role only' using errcode = '42501';
  end if;
  if v_intent = '' or v_refunded is null or v_charge is null or v_refunded < 0 or v_charge <= 0 then
    raise exception 'refund totals require an intent and a positive charge' using errcode = '22023';
  end if;
  if v_refunded > v_charge then
    return jsonb_build_object(
      'outcome', 'over_refund',
      'intent', v_intent,
      'amount_refunded', v_refunded,
      'charge_amount', v_charge
    );
  end if;

  v_status := case
    when v_refunded = 0 then 'none'
    when v_refunded = v_charge then 'full'
    else 'partial'
  end;

  select * into v_laundry
    from public.orders
    where stripe_payment_intent_id = v_intent
    for update;
  if not found and public.payment_lifecycle() then
    select j.order_id into v_job_order
      from public.job_charges c
      join public.jobs j on j.id = c.job_id
      where c.stripe_payment_intent_id = v_intent;
    if v_job_order is not null then
      select * into v_laundry from public.orders where id = v_job_order for update;
    end if;
  end if;
  if v_laundry.id is not null then
    if v_laundry.paid is not true
       and v_laundry.payment_status not in ('paid', 'charged', 'partially_refunded', 'refunded') then
      return jsonb_build_object(
        'outcome', 'illegal',
        'kind', 'laundry',
        'order_id', v_laundry.id,
        'payment_status', v_laundry.payment_status
      );
    end if;
    if public.payment_lifecycle() and exists (
      select 1 from public.job_charges c
      join public.jobs j on j.id = c.job_id
      where j.order_id = v_laundry.id and c.stripe_payment_intent_id = v_intent
    ) then
      -- A hold refund recorded before the switch came on lives only on the order.
      if v_laundry.stripe_payment_intent_id is not null
         and not exists (
           select 1 from private.job_charge_refunds r
           where r.stripe_payment_intent_id = v_laundry.stripe_payment_intent_id
         )
         and v_laundry.stripe_payment_intent_id is distinct from v_intent
         and coalesce(v_laundry.amount_refunded, 0) > 0 then
        insert into private.job_charge_refunds (stripe_payment_intent_id, order_id, amount_refunded, charge_amount)
        values (v_laundry.stripe_payment_intent_id, v_laundry.id, v_laundry.amount_refunded, greatest(v_laundry.amount_refunded, 1));
      end if;
      insert into private.job_charge_refunds (stripe_payment_intent_id, order_id, amount_refunded, charge_amount)
      values (v_intent, v_laundry.id, v_refunded, v_charge)
      on conflict (stripe_payment_intent_id) do update
        set amount_refunded = excluded.amount_refunded,
            charge_amount = excluded.charge_amount;
      select coalesce(sum(r.amount_refunded), 0), coalesce(sum(r.charge_amount), 0)
        into v_sum, v_charges
        from private.job_charge_refunds r
        where r.order_id = v_laundry.id;
      v_refunded := v_sum;
      v_status := case
        when v_sum = 0 then 'none'
        when v_charges > 0 and v_sum >= v_charges then 'full'
        else 'partial'
      end;
    end if;
    v_next_payment := case
      when v_status = 'full' then 'refunded'
      when v_status = 'partial' then 'partially_refunded'
      when v_laundry.payment_status = 'charged' then 'charged'
      else 'paid'
    end;
    if v_laundry.payment_status in ('paid', 'charged')
       and v_next_payment not in ('paid', 'charged', 'partially_refunded', 'refunded') then
      return jsonb_build_object('outcome', 'illegal', 'kind', 'laundry', 'order_id', v_laundry.id);
    end if;
    if v_laundry.payment_status = 'partially_refunded'
       and v_next_payment not in ('paid', 'charged', 'partially_refunded', 'refunded') then
      return jsonb_build_object('outcome', 'illegal', 'kind', 'laundry', 'order_id', v_laundry.id);
    end if;
    if v_laundry.payment_status = 'refunded'
       and v_next_payment not in ('paid', 'charged', 'partially_refunded', 'refunded') then
      return jsonb_build_object('outcome', 'illegal', 'kind', 'laundry', 'order_id', v_laundry.id);
    end if;
    update public.orders
      set amount_refunded = v_refunded,
          refund_status = v_status,
          payment_status = v_next_payment
      where id = v_laundry.id;
    return jsonb_build_object(
      'outcome', 'applied',
      'kind', 'laundry',
      'order_id', v_laundry.id,
      'amount_refunded', v_refunded,
      'refund_status', v_status,
      'payment_status', v_next_payment
    );
  end if;

  select * into v_retail
    from public.retail_orders
    where stripe_payment_intent_id = v_intent
    for update;
  if found then
    v_paid_like := v_retail.payment_status in ('paid', 'partially_refunded', 'refunded')
      or v_retail.status in ('paid', 'out_for_delivery', 'delivered');
    if not v_paid_like then
      return jsonb_build_object(
        'outcome', 'illegal',
        'kind', 'cart',
        'order_id', v_retail.id,
        'status', v_retail.status,
        'payment_status', v_retail.payment_status
      );
    end if;
    v_next_payment := case
      when v_status = 'full' then 'refunded'
      when v_status = 'partial' then 'partially_refunded'
      else 'paid'
    end;
    if v_retail.payment_status in ('paid', 'partially_refunded', 'refunded', 'unpaid')
       and v_next_payment not in ('paid', 'partially_refunded', 'refunded') then
      return jsonb_build_object('outcome', 'illegal', 'kind', 'cart', 'order_id', v_retail.id);
    end if;
    update public.retail_orders
      set amount_refunded = v_refunded,
          refund_status = v_status,
          payment_status = v_next_payment
      where id = v_retail.id;
    return jsonb_build_object(
      'outcome', 'applied',
      'kind', 'cart',
      'order_id', v_retail.id,
      'amount_refunded', v_refunded,
      'refund_status', v_status,
      'payment_status', v_next_payment,
      'status', v_retail.status
    );
  end if;

  select * into v_pay
    from private.shop_payments
    where stripe_payment_intent_id = v_intent
    for update;
  if found then
    select * into v_shop from public.shop_orders where id = v_pay.order_id for update;
    if v_pay.status is distinct from 'captured'
       and v_shop.payment_status not in ('paid', 'partially_refunded', 'refunded') then
      return jsonb_build_object(
        'outcome', 'illegal',
        'kind', 'shop',
        'order_id', v_shop.id,
        'payment_status', v_shop.payment_status
      );
    end if;
    v_next_payment := case
      when v_status = 'full' then 'refunded'
      when v_status = 'partial' then 'partially_refunded'
      else 'paid'
    end;
    update public.shop_orders
      set amount_refunded = v_refunded,
          refund_status = v_status,
          payment_status = v_next_payment
      where id = v_shop.id;
    return jsonb_build_object(
      'outcome', 'applied',
      'kind', 'shop',
      'order_id', v_shop.id,
      'amount_refunded', v_refunded,
      'refund_status', v_status,
      'payment_status', v_next_payment,
      'state', v_shop.state
    );
  end if;

  return jsonb_build_object('outcome', 'unknown', 'intent', v_intent);
end;
$$;

revoke all on function public.record_order_refund(text, integer, integer) from public, anon, authenticated;
grant execute on function public.record_order_refund(text, integer, integer) to service_role;
