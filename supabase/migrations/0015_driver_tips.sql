-- Driver earnings: charged, pending, and failed tips for the signed-in driver.
--
-- ratings.tip_cents is client-written and is never read (QA B-11).
--
-- orders.tip_status and orders.tip_charged_at are added by migration 0009
-- ('none', 'pending', 'charged', 'failed'). 0009 also defines
-- protect_order_payment_fields. The first draft of this migration was numbered
-- 0012 and replaced that function with a shorter body, which dropped the freeze
-- on tip_status, payment_failed_at, charge_retry_count, charge_last_attempt_at,
-- laundry_charge_token, and laundry_charge_locked_at. Commit 80d73f8 stopped
-- shipping that shorter body. Hosted already applied 0012_pg_net_schema_fix, so
-- this file is 0015 and must not reuse 0012. The statements at the bottom
-- reinstall the full 0009 freeze (and the one-live-charge index) so a database
-- that ran the short body is repaired, and a fresh apply keeps the same guard.
-- When tip_status is present, to_jsonb(orders) contains it and that value wins:
--   charged     -> orders.tip_cents, counted in totals, bucketed by tip_charged_at
--   pending     -> orders.pending_tip_cents, pending total only
--   failed      -> shown as not_charged, excluded from every total
-- When tip_status is absent, tip_cents > 0 is charged and
-- pending_tip_cents > 0 with tip_cents = 0 is pending.
-- After 0009 is applied, the same functions switch to tip_status with no rewrite.
--
-- TIP_ATTRIBUTION lives only in public.tip_attribution(): 'return' (default),
-- 'pickup', or 'split'. Return means the laundry_return driver, not the pickup.
--
-- Week start is Monday in America/Los_Angeles, in public.earnings_week_start(date)
-- and the client constant EARNINGS_WEEK_START_ISODOW.
-- A charged tip is bucketed on the Pacific date of tip_charged_at. If that is
-- not the return stop's service date, the row note is "Tip from {date}".
-- Pending and failed tips are bucketed on that service date.
-- Stops completed counts every completed stop, including store stops.
--
-- Both entry points are SECURITY INVOKER and keep rows only for auth.uid().
--
-- Rollback: supabase/rollbacks/0015_driver_tips.sql
-- The rollback drops only the earnings view and functions. It does not drop
-- tip_charged_at and it does not replace protect_order_payment_fields.

alter table public.orders
  add column if not exists tip_charged_at timestamptz;

comment on column public.orders.tip_cents is
  'Charged tip in cents. The Stripe webhook sets this when the tip PaymentIntent succeeds. Not ratings.tip_cents.';

comment on column public.orders.tip_charged_at is
  'Pacific bucketing instant for a charged tip. Null until the tip is charged.';

update public.orders
set tip_charged_at = updated_at
where tip_cents > 0
  and tip_charged_at is null;

-- TIP_ATTRIBUTION. Change only this function.
-- 'return' (default): laundry_return driver.
-- 'pickup': laundry_pickup driver.
-- 'split': both drivers; cents are divided, remainder to the return driver.
create or replace function public.tip_attribution()
returns text
language sql
immutable
as $$
  select 'return'::text
$$;

comment on function public.tip_attribution() is
  'TIP_ATTRIBUTION. return | pickup | split. Default return: the laundry_return driver, not the pickup driver.';

-- Week starts Monday. ISO day 1. Dates are America/Los_Angeles calendar dates.
create or replace function public.earnings_week_start(p_day date)
returns date
language sql
immutable
as $$
  select p_day - (extract(isodow from p_day)::int - 1)
$$;

comment on function public.earnings_week_start(date) is
  'Monday on or before p_day. Earnings weeks are Monday–Sunday, America/Los_Angeles.';

create or replace function public.driver_attributed_tips(p_from date, p_to date)
returns table (
  order_id uuid,
  bucket_date date,
  route_date date,
  city text,
  status text,
  charged_cents int,
  pending_cents int,
  display_cents int,
  charged_at timestamptz,
  note text,
  detail text,
  stop_id uuid,
  stop_kind text,
  seq int
)
language sql
stable
security invoker
set search_path = public
as $$
  with mode as (
    select public.tip_attribution() as attribution
  ),
  base as (
    select
      o.id as order_id,
      o.tip_cents,
      o.pending_tip_cents,
      o.tip_charged_at,
      case
        when to_jsonb(o)->>'tip_status' = 'charged' then 'charged'
        when to_jsonb(o)->>'tip_status' = 'pending' then 'pending'
        when to_jsonb(o)->>'tip_status' = 'failed' then 'not_charged'
        when to_jsonb(o) ? 'tip_status' and nullif(to_jsonb(o)->>'tip_status', '') is not null then 'none'
        when o.tip_cents > 0 then 'charged'
        when o.pending_tip_cents > 0 and o.tip_cents = 0 then 'pending'
        else 'none'
      end as status,
      ret.id as return_stop_id,
      ret.assigned_driver_id as return_driver,
      ret.service_date as return_date,
      ret.seq as return_seq,
      pu.id as pickup_stop_id,
      pu.assigned_driver_id as pickup_driver,
      pu.service_date as pickup_date,
      pu.seq as pickup_seq,
      nullif(btrim(a.city), '') as city
    from public.orders o
    left join public.stops ret
      on ret.order_id = o.id and ret.kind = 'laundry_return'
    left join public.stops pu
      on pu.order_id = o.id and pu.kind = 'laundry_pickup'
    left join public.addresses a on a.id = o.address_id
  ),
  chosen as (
    select
      b.*,
      b.return_driver as driver_id,
      b.return_stop_id as stop_id,
      b.return_date as route_date,
      b.return_seq as seq,
      'laundry_return'::text as stop_kind,
      case
        when m.attribution = 'split'
         and b.pickup_driver is not null
         and b.pickup_driver is distinct from b.return_driver
        then 'return_half'::text
        else 'full'::text
      end as share
    from base b
    cross join mode m
    where m.attribution in ('return', 'split')
      and b.return_driver = auth.uid()
      and b.status <> 'none'
    union all
    select
      b.*,
      b.pickup_driver,
      b.pickup_stop_id,
      b.pickup_date,
      b.pickup_seq,
      'laundry_pickup'::text,
      'full'::text
    from base b
    cross join mode m
    where m.attribution = 'pickup'
      and b.pickup_driver = auth.uid()
      and b.status <> 'none'
    union all
    select
      b.*,
      b.pickup_driver,
      b.pickup_stop_id,
      b.pickup_date,
      b.pickup_seq,
      'laundry_pickup'::text,
      'pickup_half'::text
    from base b
    cross join mode m
    where m.attribution = 'split'
      and b.pickup_driver = auth.uid()
      and b.pickup_driver is distinct from b.return_driver
      and b.status <> 'none'
  ),
  priced as (
    select
      c.order_id,
      c.driver_id,
      c.stop_id,
      c.stop_kind,
      c.seq,
      c.route_date,
      c.city,
      c.status,
      c.tip_charged_at,
      case c.share
        when 'pickup_half' then
          case when c.status = 'charged' then c.tip_cents / 2 else 0 end
        when 'return_half' then
          case when c.status = 'charged' then (c.tip_cents + 1) / 2 else 0 end
        else
          case when c.status = 'charged' then c.tip_cents else 0 end
      end as charged_cents,
      case c.share
        when 'pickup_half' then
          case when c.status = 'pending' then c.pending_tip_cents / 2 else 0 end
        when 'return_half' then
          case when c.status = 'pending' then (c.pending_tip_cents + 1) / 2 else 0 end
        else
          case when c.status = 'pending' then c.pending_tip_cents else 0 end
      end as pending_cents,
      case c.share
        when 'pickup_half' then
          case when c.status = 'charged' then c.tip_cents / 2 else c.pending_tip_cents / 2 end
        when 'return_half' then
          case when c.status = 'charged' then (c.tip_cents + 1) / 2 else (c.pending_tip_cents + 1) / 2 end
        else
          case when c.status = 'charged' then c.tip_cents else c.pending_tip_cents end
      end as display_cents
    from chosen c
  )
  select
    p.order_id,
    case
      when p.status = 'charged' then coalesce((p.tip_charged_at at time zone 'America/Los_Angeles')::date, p.route_date)
      else p.route_date
    end as bucket_date,
    p.route_date,
    p.city,
    p.status,
    p.charged_cents,
    p.pending_cents,
    p.display_cents,
    p.tip_charged_at,
    case
      when p.status = 'charged'
       and p.route_date is not null
       and coalesce((p.tip_charged_at at time zone 'America/Los_Angeles')::date, p.route_date) is distinct from p.route_date
      then 'Tip from ' || to_char(p.route_date, 'Dy, Mon FMDD')
      else null
    end as note,
    case when p.status = 'not_charged' then 'Tip didn''t go through' else null end as detail,
    p.stop_id,
    p.stop_kind,
    p.seq
  from priced p
  where case
      when p.status = 'charged' then coalesce((p.tip_charged_at at time zone 'America/Los_Angeles')::date, p.route_date)
      else p.route_date
    end between p_from and p_to
$$;
revoke all on function public.driver_attributed_tips(date, date) from public, anon;
grant execute on function public.driver_attributed_tips(date, date) to authenticated, service_role;

revoke all on function public.tip_attribution() from public, anon;
grant execute on function public.tip_attribution() to authenticated, service_role;

revoke all on function public.earnings_week_start(date) from public, anon;
grant execute on function public.earnings_week_start(date) to authenticated, service_role;

create or replace function public.driver_earnings(p_from date, p_to date)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with tips as (
    select * from public.driver_attributed_tips(p_from, p_to)
  ),
  mine as (
    select
      s.id,
      s.service_date,
      s.seq,
      s.kind::text as kind,
      s.status::text as stop_status,
      s.order_id,
      s.customer_name,
      nullif(btrim(a.city), '') as city
    from public.stops s
    left join public.orders o on o.id = s.order_id
    left join public.addresses a on a.id = o.address_id
    where s.assigned_driver_id = auth.uid()
      and s.service_date between p_from and p_to
  ),
  days as (
    select service_date as day from mine
    union
    select bucket_date from tips where bucket_date is not null
  )
  select jsonb_build_object(
    'attribution', public.tip_attribution(),
    'from', p_from,
    'to', p_to,
    'days', coalesce((
      select jsonb_agg(day_row.obj order by day_row.day desc)
      from (
        select
          d.day,
          jsonb_build_object(
            'service_date', d.day,
            'stops_completed', (
              select count(*)::int from mine m
              where m.service_date = d.day and m.stop_status = 'completed'
            ),
            'tips_charged_cents', coalesce((
              select sum(t.charged_cents)::int from tips t where t.bucket_date = d.day
            ), 0),
            'tips_pending_cents', coalesce((
              select sum(t.pending_cents)::int from tips t where t.bucket_date = d.day
            ), 0),
            'tips_charged_count', coalesce((
              select count(*)::int from tips t where t.bucket_date = d.day and t.status = 'charged'
            ), 0),
            'tips_pending_count', coalesce((
              select count(*)::int from tips t where t.bucket_date = d.day and t.status = 'pending'
            ), 0),
            'tips', coalesce((
              select jsonb_agg(jsonb_build_object(
                'order_id', t.order_id,
                'city', t.city,
                'status', t.status,
                'charged_cents', t.charged_cents,
                'pending_cents', t.pending_cents,
                'display_cents', t.display_cents,
                'charged_at', t.charged_at,
                'route_date', t.route_date,
                'note', t.note,
                'detail', t.detail,
                'stop_kind', t.stop_kind,
                'seq', t.seq
              ) order by t.charged_at desc nulls last, t.seq)
              from tips t
              where t.bucket_date = d.day
            ), '[]'::jsonb),
            'stops', coalesce((
              select jsonb_agg(jsonb_build_object(
                'stop_id', m.id,
                'seq', m.seq,
                'kind', m.kind,
                'place', coalesce(m.city, nullif(btrim(m.customer_name), '')),
                'stop_status', m.stop_status,
                'order_id', m.order_id,
                'tip_status', case
                  when t.status = 'charged' and t.bucket_date is distinct from m.service_date then 'none'
                  else coalesce(t.status, 'none')
                end,
                'amount_cents', case
                  when t.status = 'charged' and t.bucket_date is distinct from m.service_date then 0
                  else coalesce(t.display_cents, 0)
                end,
                'note', null,
                'detail', t.detail
              ) order by m.seq)
              from mine m
              left join tips t on t.stop_id = m.id and t.route_date = m.service_date
              where m.service_date = d.day
            ), '[]'::jsonb)
          ) as obj
        from days d
      ) day_row
    ), '[]'::jsonb)
  )
$$;

comment on function public.driver_earnings(date, date) is
  'Charged, pending, and failed tips for auth.uid(), plus completed stops. security_invoker. Does not read ratings.tip_cents. Failed tips are listed and omitted from totals. Charged tips bucket on tip_charged_at in America/Los_Angeles.';

revoke all on function public.driver_earnings(date, date) from public, anon;
grant execute on function public.driver_earnings(date, date) to authenticated, service_role;

-- Charged rows only, for the signed-in driver. security_invoker.
-- Drop first so a database that already ran the old 0012 file can apply this
-- again. CREATE VIEW alone aborts when the view exists, and the guard below
-- would never be installed.
drop view if exists public.driver_charged_tips;
create view public.driver_charged_tips
with (security_invoker = true) as
select
  auth.uid() as driver_id,
  order_id,
  bucket_date,
  route_date,
  city,
  charged_cents,
  charged_at,
  note
from public.driver_attributed_tips('0001-01-01'::date, '9999-12-31'::date)
where status = 'charged';

comment on view public.driver_charged_tips is
  'Charged tips for auth.uid() under tip_attribution(). security_invoker. Not ratings.tip_cents.';

revoke all on table public.driver_charged_tips from public, anon;
grant select on table public.driver_charged_tips to authenticated, service_role;

-- Stop coordinates are owned by migration 0020 (PR #17). This file does not replace create_laundry_custody or create_retail_stops.

-- One live bag charge per order. A same-named index with a different predicate
-- does not enforce that rule, so replace it. A missing index is created.
-- A wrong predicate with two live rows will raise here; that error is not swallowed.
do $$
declare
  v_def text;
begin
  select indexdef into v_def
  from pg_indexes
  where schemaname = 'public'
    and indexname = 'payments_one_live_charge';
  if v_def is null
     or v_def !~* 'unique'
     or v_def !~* '\(order_id\)'
     or v_def !~* 'processing'
     or v_def !~* 'succeeded'
     or v_def ~* 'failed'
     or v_def ~* 'canceled' then
    execute 'drop index if exists public.payments_one_live_charge';
    execute $idx$
      create unique index payments_one_live_charge
        on public.payments (order_id)
        where status in ('processing', 'succeeded')
    $idx$;
  end if;
end $$;

-- Full payment-field freeze. Same body as 0009. End-user JWTs (authenticated
-- and anon) cannot write these columns. service_role and a session with no JWT
-- can, which is how the charge functions and the webhook record a payment.
-- A client update that lists a protected column still succeeds for the other
-- columns; the protected values are put back. Errors are not swallowed.
create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.paid := false;
    new.amount_cents := null;
    new.stripe_payment_intent_id := null;
    new.stripe_payment_method_id := null;
    new.stripe_tip_payment_intent_id := null;
    new.pending_tip_cents := 0;
    new.tip_cents := 0;
    new.payment_status := 'unpaid';
    new.counted_at := null;
    new.payment_failed_at := null;
    new.charge_retry_count := 0;
    new.charge_last_attempt_at := null;
    new.laundry_charge_token := null;
    new.laundry_charge_locked_at := null;
    new.tip_status := 'none';
    new.tip_charged_at := null;
    return new;
  end if;

  new.paid := old.paid;
  new.amount_cents := old.amount_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.stripe_payment_method_id := old.stripe_payment_method_id;
  new.stripe_tip_payment_intent_id := old.stripe_tip_payment_intent_id;
  new.pending_tip_cents := old.pending_tip_cents;
  new.tip_cents := old.tip_cents;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  new.payment_failed_at := old.payment_failed_at;
  new.charge_retry_count := old.charge_retry_count;
  new.charge_last_attempt_at := old.charge_last_attempt_at;
  new.laundry_charge_token := old.laundry_charge_token;
  new.laundry_charge_locked_at := old.laundry_charge_locked_at;
  new.tip_status := old.tip_status;
  new.tip_charged_at := old.tip_charged_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_protect_payment on public.orders;
create trigger orders_protect_payment
  before insert or update on public.orders
  for each row execute procedure public.protect_order_payment_fields();

comment on function public.protect_order_payment_fields() is
  'Freezes payment columns for authenticated and anon. service_role may write them. One bag charge is also enforced by payments_one_live_charge.';

