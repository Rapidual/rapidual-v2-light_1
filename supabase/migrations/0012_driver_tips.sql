-- Driver earnings: charged, pending, and failed tips for the signed-in driver.
--
-- ratings.tip_cents is client-written and is never read (QA B-11).
--
-- orders.tip_status and orders.tip_charged_at are added by the tips migration
-- 0009 ('none', 'pending', 'charged', 'failed'). This migration does not add
-- tip_status, so it can land before or after 0009. When the column is present,
-- to_jsonb(orders) contains tip_status and that value wins:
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
-- Rollback: supabase/rollback/0012_driver_tips.sql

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

create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
declare
  v_status text;
  v_charged boolean;
begin
  -- End-user JWTs cannot write payment columns. service_role (edge functions)
  -- and direct SQL (no JWT) can. auth.role() is null outside an API request.
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    if to_jsonb(new) ? 'tip_status' and to_jsonb(new)->>'tip_status' is not null then
      v_status := to_jsonb(new)->>'tip_status';
      v_charged := v_status = 'charged';
    else
      v_status := null;
      v_charged := new.tip_cents > 0;
    end if;
    if v_charged then
      if new.tip_charged_at is null then
        new.tip_charged_at := now();
      end if;
    else
      new.tip_charged_at := null;
    end if;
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
    new.tip_charged_at := null;
    new.payment_status := 'unpaid';
    new.counted_at := null;
    return new;
  end if;

  new.paid := old.paid;
  new.amount_cents := old.amount_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.stripe_payment_method_id := old.stripe_payment_method_id;
  new.stripe_tip_payment_intent_id := old.stripe_tip_payment_intent_id;
  new.pending_tip_cents := old.pending_tip_cents;
  new.tip_cents := old.tip_cents;
  new.tip_charged_at := old.tip_charged_at;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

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

-- ── Missing stop coordinates stay null ─────────────────────
create or replace function public.create_laundry_custody(p_order uuid) returns void
language plpgsql
security definer
set search_path = public as $$
declare
  v_order orders;
  v_line text;
  v_lat double precision;
  v_lng double precision;
  v_name text;
  v_date date;
  v_return date;
  v_count int;
  v_custody bag_custody;
  v_pickup stop_status;
  v_return_status stop_status;
  i int;
begin
  select * into v_order from orders where id = p_order;
  if v_order.id is null then
    return;
  end if;
  if exists (select 1 from bags b where b.order_id = p_order) then
    return;
  end if;

  v_count := greatest(1, least(40, coalesce(v_order.estimated_bag_count, v_order.bag_count, 1)));
  v_custody := public.custody_for_stage(v_order.stage);

  for i in 1..v_count loop
    insert into bags (order_id, tag_id, seq, custody)
    values (p_order, public.bag_tag_id(p_order, i), i, v_custody);
  end loop;

  if exists (select 1 from stops s where s.order_id = p_order) then
    return;
  end if;

  select a.line1, a.lat, a.lng into v_line, v_lat, v_lng
  from addresses a where a.id = v_order.address_id;

  select coalesce(p.full_name, 'Customer') into v_name
  from profiles p where p.id = v_order.user_id;
  v_name := coalesce(v_name, 'Customer');
  v_line := coalesce(v_line, 'Pickup address');
  v_date := (v_order.scheduled_for at time zone 'America/Los_Angeles')::date;
  v_return := case when v_order.rush then v_date else v_date + 1 end;

  v_pickup := case v_order.stage
    when 'driver_enroute_pickup' then 'enroute'::stop_status
    when 'scheduled' then 'pending'::stop_status
    else 'completed'::stop_status
  end;
  v_return_status := case v_order.stage
    when 'driver_enroute_delivery' then 'enroute'::stop_status
    when 'delivered' then 'completed'::stop_status
    else 'pending'::stop_status
  end;

  insert into stops (
    service_date, seq, kind, status, order_id, customer_name, address_line, lat, lng,
    expected_bag_count, route_id, completed_at
  ) values (
    v_date, 1, 'laundry_pickup', v_pickup, p_order, v_name, v_line, v_lat, v_lng,
    v_count, v_order.route_id,
    case when v_pickup = 'completed' then now() else null end
  ), (
    v_return, 1, 'laundry_return', v_return_status, p_order, v_name, v_line, v_lat, v_lng,
    v_count, v_order.route_id,
    case when v_return_status = 'completed' then now() else null end
  );
end;
$$;

create or replace function public.create_retail_stops(p_retail uuid) returns void
language plpgsql
security definer
set search_path = public as $$
declare
  v_order retail_orders;
  v_date date;
  v_cust text;
  v_addr text;
  v_alat double precision;
  v_alng double precision;
  v_total int;
  rec record;
begin
  select * into v_order from retail_orders where id = p_retail;
  if v_order.id is null or v_order.status <> 'paid' then
    return;
  end if;
  if exists (select 1 from stops s where s.retail_order_id = p_retail) then
    return;
  end if;

  v_date := (coalesce(v_order.created_at, now()) at time zone 'America/Los_Angeles')::date;
  select coalesce(sum(qty), 1) into v_total from retail_order_items where retail_order_id = p_retail;

  select a.line1, a.lat, a.lng, coalesce(p.full_name, 'Customer')
    into v_addr, v_alat, v_alng, v_cust
  from profiles p
  left join lateral (
    select line1, lat, lng from addresses where user_id = p.id order by created_at asc limit 1
  ) a on true
  where p.id = v_order.user_id;

  for rec in
    select i.retailer_id, sum(i.qty)::int as qty
    from retail_order_items i
    where i.retail_order_id = p_retail
    group by i.retailer_id
  loop
    insert into stops (
      service_date, seq, kind, status, retail_order_id, retailer_id, customer_name,
      address_line, lat, lng, parcel_count, partner, route_id
    )
    select
      v_date,
      1,
      'retail_store_pickup',
      'pending',
      p_retail,
      rec.retailer_id,
      coalesce(l.name, initcap(replace(rec.retailer_id, '_', ' '))),
      coalesce(l.line1 || ', ' || l.city, 'Retail store'),
      l.lat,
      l.lng,
      rec.qty,
      coalesce(l.name, rec.retailer_id),
      v_order.route_id
    from (select 1) filler
    left join retailer_locations l on l.retailer_id = rec.retailer_id;
  end loop;

  insert into stops (
    service_date, seq, kind, status, retail_order_id, customer_name,
    address_line, lat, lng, parcel_count, partner, route_id
  ) values (
    v_date,
    2,
    'retail_dropoff',
    'pending',
    p_retail,
    coalesce(v_cust, 'Customer'),
    coalesce(v_addr, 'Delivery address'),
    v_alat,
    v_alng,
    greatest(coalesce(v_total, 1), 1),
    'Retail',
    v_order.route_id
  );
end;
$$;
