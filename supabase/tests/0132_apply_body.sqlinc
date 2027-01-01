-- 0132: What each order and each route really made, books a CPA can post, and what each driver was paid this year.
--
-- * Our money is laundry, trips, delivery, and commission. What we spend at a store for someone is theirs, and is kept apart, with its
--   sales tax. It's never counted as revenue.
-- * An order's profit takes off what Stripe kept, what the driver earned for its stops, its part of the miles and the Prop 22
--   guarantee, the wash, refunds, and discounts. Shares are split to the cent, so the orders add up to the ledger.
-- * Anything we don't know is left out and named. An order with a cost missing has no profit shown, never a guess.
-- * The books are double entry. Every event's debits equal its credits, and one that doesn't add up goes to "Needs a look".
-- * 1099s count what was paid in the year, not earned. The IRS limit is $2,000 for 2026. The code we had said $600.
-- Off: app_settings 'books'. Until 'starts' is set, everything is marked as test money.

insert into public.app_settings (key, value) values ('books', '{"enabled": false, "testers": [], "starts": null}'::jsonb) on conflict (key) do nothing;

create table if not exists private.tax_limits (year integer primary key check (year between 2020 and 2100), nec_cents integer not null check (nec_cents > 0), source text not null, made_by uuid, made_at timestamptz not null default now());
insert into private.tax_limits (year, nec_cents, source) values (2025, 60000, 'IRC 6041A before 2026'), (2026, 200000, 'IRS instructions for Form 1099-NEC, tax year 2026') on conflict (year) do nothing;
comment on table public.tax_1099_rollups is 'Annual driver earnings rollup. meets_threshold is paid_cents against private.tax_limits for that year: $2,000 for 2026.';
/* What Stripe says about a payment, copied down when we check it. The fee is Stripe's own number, to the cent. */
create table if not exists private.stripe_facts (
  intent_id text primary key check (intent_id ~ '^pi_[A-Za-z0-9_]+$'),
  status text not null, amount_cents integer not null, received_cents integer not null default 0, refunded_cents integer not null default 0,
  fee_cents integer check (fee_cents >= 0), live boolean not null, capture_before timestamptz, checked_at timestamptz not null default now()
);
alter table private.tax_limits enable row level security;
alter table private.stripe_facts enable row level security;
revoke all on table private.tax_limits, private.stripe_facts from public, anon, authenticated;

-- ── Money in ───────────────────────────────────────────────
/* Every charge that went through, once each. */
-- A function and not a view, so an older migration can still be undone under it.
create or replace function private.money_in()
returns table (intent_id text, kind text, order_id uuid, shop_order_id uuid, job_id uuid, cents integer, at timestamptz)
language sql stable security definer set search_path = public
as $$
  select p.stripe_payment_intent_id as intent_id, 'laundry' as kind, p.order_id, null::uuid as shop_order_id, null::uuid as job_id, p.amount_cents as cents, coalesce(p.finished_at, p.created_at) as at
    from public.payments p where p.status = 'succeeded' and p.amount_cents > 0 and not exists (select 1 from public.jobs j where j.order_id = p.order_id and j.mode = 'on_demand')
  union all
  -- Paid before each try was written down.
  select o.stripe_payment_intent_id, 'laundry', o.id, null, null, o.amount_cents, coalesce(o.counted_at, o.updated_at)
    from public.orders o where o.paid and o.amount_cents > 0 and not exists (select 1 from public.payments p where p.order_id = o.id and p.status = 'succeeded') and not exists (select 1 from public.jobs j where j.order_id = o.id and j.mode = 'on_demand')
  union all
  select c.stripe_payment_intent_id, case when j.state = 'canceled' then 'cancel' else 'laundry' end, j.order_id, null, j.id, c.captured_cents, c.updated_at from public.job_charges c join public.jobs j on j.id = c.job_id where c.status = 'captured'
  union all
  select o.stripe_tip_payment_intent_id, 'tip', o.id, null, null, o.tip_cents, coalesce(o.tip_charged_at, o.updated_at) from public.orders o where o.tip_status = 'charged' and o.tip_cents > 0
  union all
  select p.stripe_payment_intent_id, 'store', null, o.id, null, p.captured_cents, coalesce(o.closed_at, p.updated_at) from private.shop_payments p join public.shop_orders o on o.id = p.order_id where p.status = 'captured';
$$;
revoke all on function private.money_in() from public, anon, authenticated;

create or replace function private.cost_on(p_day date)
returns table (effective_on date, wash_cost_per_bag_cents integer, stripe_fee_bps integer, stripe_fee_fixed_cents integer, cac_cents integer) language sql stable security definer set search_path = public
as $$
  -- The newest number for each. A later row that leaves one blank doesn't erase it.
  with a as (select * from public.economics_cost_assumptions x where x.effective_on <= p_day), w as (select * from a where wash_cost_per_bag_cents is not null order by effective_on desc limit 1),
    f as (select * from a where stripe_fee_bps is not null and stripe_fee_fixed_cents is not null order by effective_on desc limit 1), c as (select * from a where cac_cents is not null order by effective_on desc limit 1)
  select greatest(w.effective_on, f.effective_on), w.wash_cost_per_bag_cents, f.stripe_fee_bps, f.stripe_fee_fixed_cents, c.cac_cents from (select 1) one left join w on true left join f on true left join c on true
  where coalesce(w.effective_on, f.effective_on, c.effective_on) is not null
$$;
/* What Stripe kept. Its own number when we have it, or the rate we were told. Null when we have neither. */
create or replace function private.fee_for(p_intent text, p_cents integer, p_day date, out cents integer, out exact boolean)
language sql stable security definer set search_path = public
as $$
  select coalesce(f.fee_cents, case when a.stripe_fee_bps is not null and a.stripe_fee_fixed_cents is not null then round(p_cents * a.stripe_fee_bps / 10000.0)::integer + a.stripe_fee_fixed_cents end), f.fee_cents is not null
  from (select 1) x left join private.stripe_facts f on f.intent_id = p_intent left join lateral private.cost_on(p_day) a on true;
$$;

-- ── What each stop cost us ─────────────────────────────────
/* Pay for the stop, and its part of the day's miles and the 14 days' guarantee. An open period counts what it would come to today. */
create or replace function private.stop_costs(p_from date, p_to date)
returns table (stop_id uuid, driver_id uuid, day date, kind text, order_id uuid, shop_order_id uuid, pay_cents bigint, miles_cents bigint, top_up_cents bigint)
language sql stable security definer set search_path = public
as $$
  with s as (
    select t.*, private.pay_period_start(t.service_date) as period from public.stops t
    where t.service_date between private.pay_period_start(p_from) and private.pay_period_start(p_to) + 13 and t.assigned_driver_id is not null and t.completed_at is not null and (t.status = 'completed' or (t.status = 'exception' and t.exception = 'no_show'))
  ), n as (
    select s.*, row_number() over (partition by s.assigned_driver_id, s.service_date order by s.completed_at, s.id) as d_at, count(*) over (partition by s.assigned_driver_id, s.service_date) as d_of,
      row_number() over (partition by s.assigned_driver_id, s.period order by s.completed_at, s.id) as p_at, count(*) over (partition by s.assigned_driver_id, s.period) as p_of from s
  ), miles as (
    select x.assigned_driver_id as id, x.service_date as d, coalesce((select sum(l.amount_cents) from private.driver_ledger l where l.driver_id = x.assigned_driver_id and l.kind = 'miles' and l.source like 'miles:' || x.assigned_driver_id || ':' || x.service_date || ':%'), 0) as c
    from (select distinct s.assigned_driver_id, s.service_date from s) x
  ), tops as (
    select x.assigned_driver_id as id, x.period, case when exists (select 1 from private.driver_pay_rules) and private.switch_on('driver_pay', x.assigned_driver_id) then coalesce((private.period_pay(x.assigned_driver_id, x.period) ->> 'top_up_cents')::bigint, 0) else 0 end as c
    from (select distinct s.assigned_driver_id, s.period from s) x
  )
  select n.id, n.assigned_driver_id, n.service_date, n.kind::text, n.order_id, n.shop_order_id,
    coalesce((select sum(l.amount_cents) from private.driver_ledger l where l.source = 'stop:' || n.id),
      (select sum(l.amount_cents) from public.jobs j join public.job_offers f on f.job_id = j.id join private.driver_ledger l on l.source = 'trip:' || f.id where j.order_id = n.order_id and f.driver_id = n.assigned_driver_id
        and n.kind = (case f.leg when 'pickup' then 'laundry_pickup' else 'laundry_return' end)::public.stop_kind),
      -- Paid by the stop, and this one pays nothing by itself, like the door of an order that rode along.
      case when (private.pay_rule(n.service_date)).id is not null and private.switch_on('driver_pay', n.assigned_driver_id) then 0 end),
    floor(m.c * n.d_at / n.d_of)::bigint - floor(m.c * (n.d_at - 1) / n.d_of)::bigint, floor(t.c * n.p_at / n.p_of)::bigint - floor(t.c * (n.p_at - 1) / n.p_of)::bigint
  from n join miles m on m.id = n.assigned_driver_id and m.d = n.service_date join tops t on t.id = n.assigned_driver_id and t.period = n.period
  where n.service_date between p_from and p_to;
$$;

-- ── What each order made ───────────────────────────────────
create or replace function private.order_profit(p_from date, p_to date)
returns table (order_id uuid, kind text, code text, day date, zip text, bags integer, riding boolean, stops integer,
  laundry_cents integer, trip_cents integer, delivery_cents integer, commission_cents integer, discount_cents integer, discount_kind text,
  service_cents integer, store_items_cents integer, store_tax_cents integer, receipts_cents integer, charged_cents integer, tip_cents integer,
  refund_cents integer, stripe_cents integer, stripe_exact boolean, driver_cents integer, prop22_cents integer, wash_cents integer, given_cents integer, margin_cents integer, missing text[])
language sql stable security definer set search_path = public
as $$
  with done as (
    select o.id, 'laundry' as kind, (coalesce((select max(s.completed_at) from public.stops s where s.order_id = o.id and s.kind = 'laundry_return' and s.status = 'completed'), o.updated_at) at time zone 'America/Los_Angeles')::date as day from public.orders o where o.stage = 'delivered'
    union all select o.id, 'store', (o.delivered_at at time zone 'America/Los_Angeles')::date from public.shop_orders o where o.delivery = 'delivered' and o.delivered_at is not null and o.state = 'confirmed'
  ), d as (select * from done where day between p_from and p_to),
  -- A pickup can be weeks before the return. Far enough back to have both.
  costs as (select c.* from private.stop_costs(p_from - 45, p_to) c),
  driving as (
    select d.id, count(c.stop_id)::integer as stops, count(*) filter (where c.stop_id is not null and c.pay_cents is null) as unknown, coalesce(sum(c.pay_cents + c.miles_cents), 0)::integer as pay, coalesce(sum(c.top_up_cents), 0)::integer as top
    from d left join costs c on (d.kind = 'laundry' and c.order_id = d.id) or (d.kind = 'store' and c.shop_order_id = d.id) group by d.id
  ), fees as (
    select d.id, sum(f.cents)::integer as cents, bool_and(f.exact) as exact, count(*) filter (where f.cents is null) as unknown
    from d join private.money_in() m on (d.kind = 'laundry' and m.order_id = d.id) or (d.kind = 'store' and m.shop_order_id = d.id) cross join lateral private.fee_for(m.intent_id, m.cents, (m.at at time zone 'America/Los_Angeles')::date) f group by d.id
  ), wash as (
    select d.id, o.zip, o.bag_count as bags, o.counted_at is not null as counted, o.rewash_of is not null as again, o.paid, o.tip_status, o.tip_cents, o.amount_refunded, d.day,
      case when o.rewash_of is null then o.bag_count * private.bag_tier_cents(o.bag_count) else 0 end as list, case when o.rewash_of is null then coalesce(j.trip_fee_cents + j.night_fee_cents, 0) else 0 end as trips,
      case when o.rewash_of is null then o.amount_cents else 0 end as amount, coalesce(u.priced, o.promo_code) as code, k.wash_cost_per_bag_cents as wash_each,
      (select coalesce(sum(c.by_hand_cents), 0) from public.claims c where c.order_id = o.id)::integer as given
    from d join public.orders o on o.id = d.id left join public.jobs j on j.order_id = o.id and j.mode = 'on_demand'
      left join lateral (select c.priced from private.partner_uses x join private.partner_codes c on c.code = x.code where x.order_id = o.id) u on true left join lateral private.cost_on(d.day) k on true where d.kind = 'laundry'
  ), shop as (
    select d.id, o.zip, o.delivery_cents, o.kind as shop_kind, o.laundry_order_id is not null as riding, coalesce(o.final_items_cents, o.items_cents) as items, coalesce(o.final_tax_cents, o.tax_cents) as tax, p.captured_cents, p.status as pay, o.amount_refunded, d.day,
      (select coalesce(sum(l.commission_cents), 0) from private.partner_ledger l where l.order_id = o.id and l.kind = 'sale')::integer as commission,
      (select sum(t.receipt_cents + coalesce(t.receipt_tax_cents, 0)) from public.shop_order_stores t where t.order_id = o.id and t.receipt_cents is not null)::integer as receipts,
      exists (select 1 from public.shop_order_stores t where t.order_id = o.id and t.receipt_cents is null and exists (select 1 from public.shop_order_items i where i.order_id = o.id and i.store_id = t.store_id and coalesce(i.confirmed_qty, 0) > 0)) as no_receipt,
      (select coalesce(sum(c.by_hand_cents), 0) from public.claims c where c.shop_order_id = o.id)::integer as given
    from d join public.shop_orders o on o.id = d.id left join private.shop_payments p on p.order_id = o.id where d.kind = 'store'
  ), x as (
    select w.id, 'laundry' as kind, w.day, w.zip, w.bags, false as riding, w.list as laundry, w.trips as trip, 0 as delivery, 0 as commission, w.list + w.trips - w.amount as off,
      case when w.list + w.trips = w.amount then null when w.code ~ '^CR' then 'neighbor' when w.code ~ '^(P|D)[0-9]+-' then 'partner' else 'promo' end as off_kind,
      w.amount as service, 0 as items, 0 as tax, null::integer as receipts, w.amount as charged, case when w.tip_status = 'charged' then w.tip_cents else 0 end as tip, w.amount_refunded as refund, w.given,
      case when w.counted then w.wash_each * w.bags end as wash,
      array_remove(array[case when not w.counted then 'bag_count' end, case when not w.again and not w.paid then 'unpaid' end, case when w.wash_each is null then 'wash_cost' end, case when not w.again and w.list + w.trips < w.amount then 'price' end], null) as gaps, w.again as free
    from wash w
    union all
    select s.id, 'store', s.day, s.zip, null, s.riding, 0, 0, s.delivery_cents, s.commission, 0, null, s.delivery_cents + s.commission, s.items, s.tax, s.receipts, s.captured_cents, 0, s.amount_refunded, s.given, 0,
      array_remove(array[case when s.pay is distinct from 'captured' then 'unpaid' end, case when s.shop_kind = 'same_day' and s.no_receipt then 'receipt' end, case when s.pay = 'captured' and s.captured_cents <> s.items + s.tax + s.delivery_cents then 'price' end], null), false
    from shop s
  ), y as (
    select x.*, v.stops, v.pay, v.top, f.cents as fee, f.exact, x.gaps || array_remove(array[case when v.stops = 0 or v.unknown > 0 then 'driver_pay' end, case when not x.free and x.service > 0 and (f.id is null or f.unknown > 0) and not 'unpaid' = any (x.gaps) then 'stripe_fee' end], null) as missing
    from x join driving v on v.id = x.id left join fees f on f.id = x.id
  )
  select y.id, y.kind, private.shop_code(y.id), y.day, y.zip, y.bags, y.riding, y.stops, y.laundry, y.trip, y.delivery, y.commission, y.off, y.off_kind, y.service, y.items, y.tax, y.receipts, y.charged, y.tip, y.refund, y.fee, coalesce(y.exact, false), y.pay, y.top, y.wash, y.given,
    case when cardinality(y.missing) = 0 then y.service - y.refund - coalesce(y.fee, 0) - y.pay - y.top - coalesce(y.wash, 0) - y.given
      -- When we paid the store more than we charged for its things, that's ours. Less, and it's owed back.
      + case when y.receipts is not null then least(0, y.items + y.tax - y.receipts) else 0 end end, y.missing
  from y order by y.day desc, y.kind, y.id;
$$;

/* A driver's day: each order's profit, split evenly over the stops it took to do it. */
create or replace function private.route_profit(p_from date, p_to date)
returns table (day date, driver_id uuid, stops integer, laundry_stops integer, store_stops integer, dual boolean, service_cents bigint, driver_cents bigint, margin_cents bigint, unknown integer)
language sql stable security definer set search_path = public
as $$
  with o as (select * from private.order_profit(p_from, least(p_to + 45, private.oc_now()::date))), c as (select * from private.stop_costs(p_from, p_to)),
  j as (
    select c.*, o.order_id as oid, o.stops as n, row_number() over (partition by coalesce(c.order_id, c.shop_order_id) order by c.day, c.stop_id) as at, o.service_cents as svc,
      -- Before driving. This day's driver is counted once, as what this day cost.
      case when cardinality(o.missing) = 0 then o.margin_cents + o.driver_cents + o.prop22_cents end as before from c left join o on (c.order_id = o.order_id and o.kind = 'laundry') or (c.shop_order_id = o.order_id and o.kind = 'store')
  )
  select j.day, j.driver_id, count(*)::integer, count(*) filter (where j.kind in ('laundry_pickup', 'laundry_return'))::integer, count(*) filter (where j.kind in ('retail_store_pickup', 'retail_dropoff'))::integer,
    bool_or(j.kind in ('laundry_pickup', 'laundry_return')) and bool_or(j.kind in ('retail_store_pickup', 'retail_dropoff')),
    coalesce(sum(j.svc / greatest(j.n, 1)), 0)::bigint, sum(coalesce(j.pay_cents, 0) + j.miles_cents + j.top_up_cents)::bigint,
    case when bool_and(j.before is not null and j.pay_cents is not null) then round(sum(j.before::numeric / greatest(j.n, 1)) - sum(j.pay_cents + j.miles_cents + j.top_up_cents))::bigint end, count(*) filter (where j.before is null or j.pay_cents is null)::integer
  from j group by j.day, j.driver_id;
$$;

-- ── The books ──────────────────────────────────────────────
/* Debits and credits for everything that moved in those days. Each event adds up to nothing. */
create or replace function private.book_lines(p_from date, p_to date)
returns table (day date, event text, ref text, account text, debit integer, credit integer, note text)
language sql stable security definer set search_path = public
as $$
  with m as (select x.*, (x.at at time zone 'America/Los_Angeles')::date as d, coalesce(x.intent_id, x.kind || ':' || coalesce(x.order_id, x.shop_order_id, x.job_id)) as ev from private.money_in() x),
  span as (select p_from::timestamp at time zone 'America/Los_Angeles' as a, (p_to + 1)::timestamp at time zone 'America/Los_Angeles' as z),
  -- The whole price of a laundry order is booked with its first charge. A second one only adds to what Stripe holds.
  l as (select m.*, row_number() over (partition by m.order_id order by m.at, m.ev) as nth, sum(m.cents) over (partition by m.order_id) as took from m where m.kind = 'laundry' and m.order_id is not null),
  lo as (
    select l.*, o.bag_count * private.bag_tier_cents(o.bag_count) as list, coalesce(j.trip_fee_cents + j.night_fee_cents, 0) as trips, coalesce((select c.priced from private.partner_uses x join private.partner_codes c on c.code = x.code where x.order_id = o.id), o.promo_code) as code
    from l join public.orders o on o.id = l.order_id left join public.jobs j on j.order_id = o.id and j.mode = 'on_demand' where l.nth = 1 and o.counted_at is not null
  ),
  raw as (
    -- What came in.
    select m.d, m.ev as event, coalesce(private.shop_code(coalesce(m.order_id, m.shop_order_id)), 'pickup') as ref, 'Stripe clearing' as account, m.cents as amount, initcap(m.kind) || ' charge' as note from m
    union all select m.d, m.ev, private.shop_code(m.order_id), 'Tips owed to drivers', -m.cents, 'All of it is the driver''s' from m where m.kind = 'tip'
    union all select m.d, m.ev, 'pickup', 'Cancel fees', -m.cents, null from m where m.kind = 'cancel'
    union all select lo.d, lo.ev, private.shop_code(lo.order_id), 'Laundry revenue', -lo.list, 'List price' from lo
    union all select lo.d, lo.ev, private.shop_code(lo.order_id), 'Trip and night fees', -lo.trips, null from lo
    union all select lo.d, lo.ev, private.shop_code(lo.order_id), case when lo.code ~ '^CR' then 'Discounts: neighbor credits' when lo.code ~ '^(P|D)[0-9]+-' then 'Discounts: partner codes' else 'Discounts: promo codes' end, greatest(0, lo.list + lo.trips - lo.took)::integer, null from lo
    -- Taken in more than one charge: the first event says so, and each later one settles it.
    union all select lo.d, lo.ev, private.shop_code(lo.order_id), 'Laundry still to collect', (lo.took - lo.cents)::integer, 'Charged separately' from lo
    union all select l.d, l.ev, private.shop_code(l.order_id), 'Laundry still to collect', -l.cents, null from l where l.nth > 1
    union all select m.d, m.ev, private.shop_code(o.id), 'Delivery fees', -o.delivery_cents, null from m join public.shop_orders o on o.id = m.shop_order_id
    union all select m.d, m.ev, private.shop_code(o.id), 'Customer store purchases', -(coalesce(o.final_items_cents, o.items_cents) + coalesce(o.final_tax_cents, o.tax_cents)), 'Things and sales tax. Not ours' from m join public.shop_orders o on o.id = m.shop_order_id
    -- What Stripe kept. Only its own number is booked, never the rate.
    union all select m.d, 'fee:' || m.ev, coalesce(private.shop_code(coalesce(m.order_id, m.shop_order_id)), 'pickup'), a.account, f.fee_cents * a.sign, 'From Stripe' from m join private.stripe_facts f on f.intent_id = m.intent_id cross join (values ('Stripe fees', 1), ('Stripe clearing', -1)) a(account, sign) where f.fee_cents > 0
    -- What we bought.
    union all select (coalesce(o.closed_at, o.placed_at) at time zone 'America/Los_Angeles')::date, 'receipt:' || t.order_id || ':' || t.store_id, private.shop_code(o.id), a.account, (t.receipt_cents + coalesce(t.receipt_tax_cents, 0)) * a.sign, t.store_name
      from public.shop_order_stores t join public.shop_orders o on o.id = t.order_id cross join (values ('Customer store purchases', 1), ('Purchases card', -1)) a(account, sign) where t.receipt_cents is not null
    -- A local store's own sales, and what we keep of them.
    union all select (g.earned_at at time zone 'America/Los_Angeles')::date, g.source, private.shop_code(g.order_id), a.account, case a.account when 'Owed to local stores' then -g.amount_cents when 'Store commission' then -g.commission_cents else g.amount_cents + g.commission_cents end, null
      from private.partner_ledger g cross join (values ('Customer store purchases'), ('Owed to local stores'), ('Store commission')) a(account)
    -- What went back.
    union all select (r.updated_at at time zone 'America/Los_Angeles')::date, 'refund:' || r.id, private.shop_code(r.order_id), a.account, r.amount_cents * a.sign, r.reason from private.order_refunds r cross join (values ('Refunds: laundry', 1), ('Stripe clearing', -1)) a(account, sign) where r.status = 'succeeded'
    union all select (r.created_at at time zone 'America/Los_Angeles')::date, 'refund:' || r.id, private.shop_code(r.order_id), a.account, r.cents * a.sign, r.reason from private.shop_refunds r cross join (values ('Refunds: store orders', 1), ('Stripe clearing', -1)) a(account, sign) where r.status = 'succeeded'
    union all select (coalesce(o.counted_at, o.updated_at) at time zone 'America/Los_Angeles')::date, 'refund-by-hand:' || o.id, private.shop_code(o.id), a.account, (o.amount_refunded - q.known) * a.sign, 'Refunded in Stripe, not here. Check the day' from public.orders o
      cross join lateral (select coalesce(sum(r.amount_cents), 0)::integer as known from private.order_refunds r where r.order_id = o.id and r.status = 'succeeded') q cross join (values ('Refunds: laundry', 1), ('Stripe clearing', -1)) a(account, sign) where o.amount_refunded > q.known
    union all select (coalesce(o.closed_at, o.placed_at) at time zone 'America/Los_Angeles')::date, 'refund-by-hand:' || o.id, private.shop_code(o.id), a.account, (o.amount_refunded - q.known) * a.sign, 'Refunded in Stripe, not here. Check the day' from public.shop_orders o
      cross join lateral (select coalesce(sum(r.cents), 0)::integer as known from private.shop_refunds r where r.order_id = o.id and r.status = 'succeeded') q cross join (values ('Refunds: store orders', 1), ('Stripe clearing', -1)) a(account, sign) where o.amount_refunded > q.known
    -- What drivers earned, and what we sent them.
    union all select (g.earned_at at time zone 'America/Los_Angeles')::date, 'driver:' || g.source, 'driver', a.account, g.amount_cents * a.sign, g.kind from private.driver_ledger g
      cross join lateral (values (case g.kind when 'tip' then 'Tips owed to drivers' when 'top_up' then 'Prop 22 top-ups' when 'health' then 'Driver health stipends' else 'Driver pay' end, 1), ('Owed to drivers', -1)) a(account, sign)
    union all select (p.sent_at at time zone 'America/Los_Angeles')::date, 'payout:' || p.id, 'driver', a.account, p.amount_cents * a.sign, 'Sent by Stripe' from private.driver_payouts p cross join (values ('Owed to drivers', 1), ('Stripe clearing', -1)) a(account, sign) where p.status = 'sent'
    union all select (p.sent_at at time zone 'America/Los_Angeles')::date, 'payout:' || p.id, 'store', a.account, p.amount_cents * a.sign, 'Sent by Stripe' from private.partner_payouts p cross join (values ('Owed to local stores', 1), ('Stripe clearing', -1)) a(account, sign) where p.status = 'sent'
  ), x as (select * from raw where d between p_from and p_to and amount <> 0),
  off as (select x.d, x.event, min(x.ref) as ref, sum(x.amount)::integer as gap from x group by x.d, x.event having sum(x.amount) <> 0)
  select q.d, q.event, q.ref, q.account, greatest(q.amount, 0), greatest(-q.amount, 0), q.note from (select x.d, x.event, x.ref, x.account, x.amount, x.note from x union all select off.d, off.event, off.ref, 'Needs a look', -off.gap, 'The parts of this one don''t add up' from off) q
  order by q.d, q.event, q.account;
$$;

create or replace function private.books_test(p_from date)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(p_from < (select (s.value ->> 'starts')::date from public.app_settings s where s.key = 'books'), true) $$;
create or replace function private.books_ready(p_month date)
returns date language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_month is null or p_month < '2026-01-01' or p_month > private.oc_now()::date then raise exception 'Pick a month that''s started.' using errcode = '22023', hint = 'said'; end if;
  return date_trunc('month', p_month)::date;
end;
$$;

create or replace function public.money_board(p_month date)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_from date := private.books_ready(p_month);
  v_to date := least((v_from + interval '1 month')::date - 1, private.oc_now()::date);
begin
  perform private.post_earnings();
  return (with o as (select * from private.order_profit(v_from, v_to)), r as (select * from private.route_profit(v_from, v_to)), b as (select * from private.book_lines(v_from, v_to))
    select jsonb_build_object('on', private.switch_on('books', auth.uid()), 'month', v_from, 'to', v_to, 'test', private.books_test(v_from), 'starts', (select s.value ->> 'starts' from public.app_settings s where s.key = 'books'),
      'costs', (select jsonb_build_object('from', a.effective_on, 'wash_cents', a.wash_cost_per_bag_cents, 'stripe_bps', a.stripe_fee_bps, 'stripe_fixed_cents', a.stripe_fee_fixed_cents) from private.cost_on(v_to) a),
      'sum', (select jsonb_build_object('orders', count(*), 'known', count(*) filter (where cardinality(missing) = 0), 'laundry_cents', coalesce(sum(laundry_cents), 0), 'trip_cents', coalesce(sum(trip_cents), 0), 'delivery_cents', coalesce(sum(delivery_cents), 0), 'commission_cents', coalesce(sum(commission_cents), 0),
          'discount_cents', coalesce(sum(discount_cents), 0), 'service_cents', coalesce(sum(service_cents), 0), 'store_cents', coalesce(sum(store_items_cents + store_tax_cents), 0), 'refund_cents', coalesce(sum(refund_cents), 0), 'tip_cents', coalesce(sum(tip_cents), 0),
          'stripe_cents', coalesce(sum(stripe_cents), 0), 'driver_cents', coalesce(sum(driver_cents), 0), 'prop22_cents', coalesce(sum(prop22_cents), 0), 'wash_cents', coalesce(sum(wash_cents), 0), 'given_cents', coalesce(sum(given_cents), 0),
          'margin_cents', sum(margin_cents), 'margin_service_cents', coalesce(sum(service_cents) filter (where margin_cents is not null), 0), 'fee_exact', coalesce(bool_and(stripe_exact) filter (where stripe_cents is not null), false)) from o),
      'missing', (select coalesce(jsonb_object_agg(q.m, q.n), '{}') from (select m, count(*) as n from o, unnest(o.missing) m group by m) q),
      'orders', (select coalesce(jsonb_agg(to_jsonb(q) order by q.day desc, q.order_id), '[]') from (select * from o order by day desc, order_id limit 200) q),
      'routes', (select coalesce(jsonb_agg(to_jsonb(q) || jsonb_build_object('name', coalesce(p.full_name, 'Former driver')) order by q.day desc, p.full_name), '[]') from (select * from r order by day desc limit 100) q left join public.profiles p on p.id = q.driver_id),
      'look', (select count(distinct event) from b where account = 'Needs a look'), 'fees_missing', (select count(*) from private.money_in() m where (m.at at time zone 'America/Los_Angeles')::date between v_from and v_to and not exists (select 1 from private.stripe_facts f where f.intent_id = m.intent_id and f.fee_cents is not null)),
      -- The first version of Shop. Nothing sells that way now, and it isn't in these numbers.
      'old_carts', (select count(*) from public.retail_orders c where (c.created_at at time zone 'America/Los_Angeles')::date between v_from and v_to and c.payment_status in ('paid', 'partially_refunded', 'refunded'))));
end;
$$;
/* orders: each order's profit. journal: the books by day and account. entries: every debit and credit. */
create or replace function public.money_export(p_month date, p_kind text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_from date := private.books_ready(p_month);
  v_to date := least((v_from + interval '1 month')::date - 1, private.oc_now()::date);
  v jsonb;
begin
  perform private.post_earnings();
  if p_kind = 'orders' then select jsonb_agg(to_jsonb(q) - 'order_id' order by q.day, q.kind, q.code) into v from private.order_profit(v_from, v_to) q;
  elsif p_kind = 'journal' then
    select jsonb_agg(jsonb_build_object('day', q.day, 'account', q.account, 'debit_cents', greatest(q.net, 0), 'credit_cents', greatest(-q.net, 0)) order by q.day, q.net < 0, q.account) into v
      from (select b.day, b.account, sum(b.debit - b.credit) as net from private.book_lines(v_from, v_to) b group by 1, 2 having sum(b.debit - b.credit) <> 0) q;
  elsif p_kind = 'entries' then select jsonb_agg(jsonb_build_object('day', b.day, 'event', b.event, 'order', b.ref, 'account', b.account, 'debit_cents', b.debit, 'credit_cents', b.credit, 'note', b.note)) into v from private.book_lines(v_from, v_to) b;
  else raise exception 'Pick a file' using errcode = '22023'; end if;
  return jsonb_build_object('test', private.books_test(v_from), 'from', v_from, 'to', v_to, 'rows', coalesce(v, '[]'));
end;
$$;
/* What each driver was paid in a year, which is what a 1099 reports, and what's earned and not paid yet, which isn't on it. */
create or replace function public.driver_tax_year(p_year integer)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_limit private.tax_limits;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_year is null or p_year not between 2026 and extract(year from private.oc_now())::integer then raise exception 'Pick a year that''s started.' using errcode = '22023', hint = 'said'; end if;
  perform private.post_earnings();
  select * into v_limit from private.tax_limits t where t.year <= p_year order by t.year desc limit 1;
  return jsonb_build_object('year', p_year, 'limit_cents', v_limit.nec_cents, 'limit_known', v_limit.year = p_year, 'drivers', coalesce((select jsonb_agg(to_jsonb(q) order by q.paid_cents desc, q.name) from (
    select x.id as driver_id, coalesce(p.full_name, 'Former driver') as name, x.paid_cents, x.tips_cents, x.top_up_cents, x.health_cents, x.paid_cents - x.tips_cents - x.top_up_cents - x.health_cents as pay_cents, x.payouts, x.owed_cents, x.test_cents,
      coalesce((select a.ready from private.driver_payout_accounts a where a.driver_id = x.id and a.live), false) as stripe_ready, x.paid_cents >= v_limit.nec_cents as needs_form
    from (select d.id,
        coalesce((select sum(y.amount_cents) from private.driver_payouts y where y.driver_id = d.id and y.status = 'sent' and y.live and extract(year from y.sent_at at time zone 'America/Los_Angeles') = p_year), 0)::bigint as paid_cents,
        coalesce((select sum(y.amount_cents) from private.driver_payouts y where y.driver_id = d.id and y.status = 'sent' and not y.live and extract(year from y.sent_at at time zone 'America/Los_Angeles') = p_year), 0)::bigint as test_cents,
        (select count(*) from private.driver_payouts y where y.driver_id = d.id and y.status = 'sent' and y.live and extract(year from y.sent_at at time zone 'America/Los_Angeles') = p_year) as payouts,
        coalesce(k.tips, 0)::bigint as tips_cents, coalesce(k.top, 0)::bigint as top_up_cents, coalesce(k.health, 0)::bigint as health_cents,
        coalesce((select sum(l.amount_cents) from private.driver_ledger l where l.driver_id = d.id and l.payout_id is null), 0)::bigint as owed_cents
      from (select distinct l.driver_id as id from private.driver_ledger l where l.earned_at < make_date(p_year + 1, 1, 1)::timestamp at time zone 'America/Los_Angeles') d
        left join lateral (select sum(l.amount_cents) filter (where l.kind = 'tip') as tips, sum(l.amount_cents) filter (where l.kind = 'top_up') as top, sum(l.amount_cents) filter (where l.kind = 'health') as health
          from private.driver_ledger l join private.driver_payouts y on y.id = l.payout_id where l.driver_id = d.id and y.status = 'sent' and y.live and extract(year from y.sent_at at time zone 'America/Los_Angeles') = p_year) k on true) x
      left join public.profiles p on p.id = x.id where x.paid_cents > 0 or x.owed_cents > 0 or x.test_cents > 0) q), '[]'));
end;
$$;

create or replace function public.save_costs(p_from date, p_wash_cents integer, p_stripe_bps integer, p_stripe_fixed_cents integer, p_note text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_from is null or p_from < '2026-01-01' or p_from > private.oc_now()::date + 90 then raise exception 'Choose the day it started.' using errcode = '22023', hint = 'said'; end if;
  if p_wash_cents not between 0 and 5000 then raise exception 'Check the wash cost. It''s for one bag.' using errcode = '22023', hint = 'said'; end if;
  if (p_stripe_bps is null) <> (p_stripe_fixed_cents is null) or p_stripe_bps not between 0 and 1000 or p_stripe_fixed_cents not between 0 and 200 then raise exception 'Check Stripe''s rate. It''s a percent and a few cents.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p_note, ''))) not between 2 and 300 then raise exception 'Say where the numbers came from.' using errcode = '22023', hint = 'said'; end if;
  insert into public.economics_cost_assumptions as a (effective_on, wash_cost_per_bag_cents, stripe_fee_bps, stripe_fee_fixed_cents, cac_cents, notes) values (p_from, p_wash_cents, p_stripe_bps, p_stripe_fixed_cents, (select c.cac_cents from private.cost_on(p_from) c), btrim(p_note))
    on conflict (effective_on) do update set wash_cost_per_bag_cents = excluded.wash_cost_per_bag_cents, stripe_fee_bps = excluded.stripe_fee_bps, stripe_fee_fixed_cents = excluded.stripe_fee_fixed_cents, notes = excluded.notes;
end;
$$;
/* The day real money began. Before it, every file and screen says test. */
create or replace function public.start_books(p_day date)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_day is not null and (p_day < '2026-12-01' or p_day > private.oc_now()::date + 90) then raise exception 'Choose the day real money started.' using errcode = '22023', hint = 'said'; end if;
  update public.app_settings set value = value || jsonb_build_object('starts', p_day) where key = 'books';
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.cost_on(date)', 'private.fee_for(text, integer, date)', 'private.stop_costs(date, date)', 'private.order_profit(date, date)', 'private.route_profit(date, date)', 'private.book_lines(date, date)', 'private.books_test(date)', 'private.books_ready(date)',
    'public.money_board(date)', 'public.money_export(date, text)', 'public.driver_tax_year(integer)', 'public.save_costs(date, integer, integer, integer, text)', 'public.start_books(date)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['money_board(date)', 'money_export(date, text)', 'driver_tax_year(integer)', 'save_costs(date, integer, integer, integer, text)', 'start_books(date)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
