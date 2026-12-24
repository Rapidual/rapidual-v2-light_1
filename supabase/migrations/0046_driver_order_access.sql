-- Drivers and WashHQ staff no longer read the orders table.
--
-- Row level security picks rows, not columns. "assigned driver reads orders"
-- (0005) let a driver read every column of an assigned order, including
-- laundry_charge_token and stripe_payment_method_id. The table grant covers all
-- columns, and customers still read their own payment method id, so a column
-- revoke would break the released customer app.
--
-- Staff now call staff_orders(), which returns the few columns the job needs.
-- It never returns a payment column. Customers and admins read orders as before.
--
-- Side effect, wanted: a driver who opens the customer app no longer sees
-- orders they carried, because those rows are not theirs to read.
--
-- An older driver app keeps working. The wash preferences line on a stop is
-- missing until that app is updated, because it was read through orders.

drop policy if exists "assigned driver reads orders" on public.orders;
drop policy if exists "assigned driver updates orders" on public.orders;
drop policy if exists "washhq reads orders" on public.orders;

create or replace function public.staff_orders(p_orders uuid[])
returns table (
  id uuid,
  stage order_stage,
  bag_count integer,
  scheduled_for timestamptz,
  preferences jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.stage, o.bag_count, o.scheduled_for, o.preferences
  from public.orders o
  where o.id = any (p_orders)
    and (
      public.is_admin()
      or public.is_washhq()
      or public.driver_assigned_to_order(o.id)
    )
$$;

comment on function public.staff_orders(uuid[]) is
  'What a driver, WashHQ, or an admin needs from an order. Never add a payment column.';

revoke all on function public.staff_orders(uuid[]) from public, anon;
grant execute on function public.staff_orders(uuid[]) to authenticated, service_role;

-- Earnings read orders as the driver, so they need their own narrow door. They
-- stay security invoker, as 0015 asserts. This returns the tip columns of the
-- caller's own assigned orders and nothing else.
create or replace function public.assigned_order_tips()
returns table (
  id uuid,
  address_id uuid,
  tip_cents integer,
  pending_tip_cents integer,
  tip_status text,
  tip_charged_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.address_id, o.tip_cents, o.pending_tip_cents, o.tip_status, o.tip_charged_at
  from public.orders o
  where o.id in (
    select s.order_id from public.stops s
    where s.assigned_driver_id = auth.uid() and s.order_id is not null
  )
$$;

revoke all on function public.assigned_order_tips() from public, anon;
grant execute on function public.assigned_order_tips() to authenticated, service_role;

-- Same bodies as 0015. Only the source of the tip columns changed.
create or replace function public.driver_attributed_tips(p_from date, p_to date)
 returns TABLE(order_id uuid, bucket_date date, route_date date, city text, status text, charged_cents integer, pending_cents integer, display_cents integer, charged_at timestamp with time zone, note text, detail text, stop_id uuid, stop_kind text, seq integer)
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
    from public.assigned_order_tips() o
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
    left join public.assigned_order_tips() o on o.id = s.order_id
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

-- This policy looked through orders, so a driver would have lost the photos.
-- Same people as before: the owner, the assigned driver, WashHQ, and admins.
drop policy if exists "order owner reads custody files" on storage.objects;
create policy "order owner reads custody files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'custody-photos'
    and public.safe_uuid((storage.foldername(name))[2]) is not null
    and public.can_see_laundry_order(public.safe_uuid((storage.foldername(name))[2]))
  );
