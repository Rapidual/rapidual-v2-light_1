-- 0127: One screen for a live day. Every open laundry and store stop with the time it's due, everything a customer or
-- WashHQ reported, and money back on a store order by amount, with a reason and never more than we took.
-- It also keeps how we know where a branch is, so a person checking it knows which ones to look at twice.
-- Off: app_settings 'ops_room'.

insert into public.app_settings (key, value) values ('ops_room', '{"enabled": false, "testers": [], "amber_minutes": 45}'::jsonb) on conflict (key) do nothing;

-- ── Where a branch really is ───────────────────────────────
-- both: a map has the store there, and the Census has the address there. map or address: only one of them does.
-- store: the retailer's own page. search: our app looked the address up. Null: nobody has said.
alter table public.stores add column if not exists placed text;
alter table public.stores drop constraint if exists stores_placed_check;
alter table public.stores add constraint stores_placed_check check (placed in ('both', 'map', 'address', 'store', 'search'));
create or replace function public.note_branch_places(p_rows jsonb)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  update public.stores s set placed = x.placed from jsonb_to_recordset(p_rows) x(chain text, line1 text, zip text, placed text)
    where s.chain_id = x.chain and lower(s.line1) = lower(btrim(x.line1)) and s.zip = x.zip and x.placed in ('both', 'map', 'address', 'store', 'search');
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ── Money back on a store order, by amount ─────────────────
alter table private.shop_refunds add column if not exists reason text not null default 'item';
alter table private.shop_refunds add column if not exists request_id uuid;
alter table private.shop_refunds drop constraint if exists shop_refunds_reason_check;
alter table private.shop_refunds add constraint shop_refunds_reason_check check (reason in ('item', 'missing', 'quality', 'damage', 'late', 'other'));
create unique index if not exists shop_refunds_request on private.shop_refunds (request_id);
/* What's left to give back: what the card paid, less every refund that hasn't failed. */
create or replace function private.shop_left(p_order uuid)
returns integer language sql stable security definer set search_path = public
as $$ select greatest(0, coalesce((select p.captured_cents from private.shop_payments p where p.order_id = p_order and p.status = 'captured'), 0) - coalesce((select sum(r.cents) from private.shop_refunds r where r.order_id = p_order and r.status <> 'failed'), 0))::integer $$;
/* `p_request` is made once for each refund on the phone. The same one again is the same refund, not another. */
create or replace function public.refund_same_day_amount(p_order uuid, p_cents integer, p_reason text, p_note text, p_request uuid)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  p private.shop_payments;
  r private.shop_refunds;
begin
  if not public.is_admin() then raise exception 'Only an admin can refund' using errcode = '42501', hint = 'admin'; end if;
  if not private.switch_on('ops_room', auth.uid()) then raise exception 'This isn''t open yet.' using errcode = 'P0001', hint = 'off'; end if;
  -- Two people refunding at once take turns, so together they can't pass what's left.
  select * into p from private.shop_payments where order_id = p_order for update;
  select * into r from private.shop_refunds where request_id = p_request;
  if r.id is not null then
    if r.order_id <> p_order then raise exception 'That refund is for another order' using errcode = 'P0001', hint = 'other'; end if;
    if r.status = 'failed' then
      if r.cents > private.shop_left(p_order) then raise exception 'That''s more than is left on this order' using errcode = 'P0001', hint = 'amount'; end if;
      update private.shop_refunds set status = 'new', attempt = attempt + 1, stripe_refund_id = null, failure = null where id = r.id;
    end if;
    return r.cents;
  end if;
  if p_request is null or p_reason is null or p_reason not in ('missing', 'quality', 'damage', 'late', 'other') or length(btrim(coalesce(p_note, ''))) not between 2 and 300 then raise exception 'Say why, in a few words' using errcode = '22023', hint = 'why'; end if;
  if p.status is distinct from 'captured' or not exists (select 1 from public.shop_orders o where o.id = p_order and o.kind = 'same_day') then raise exception 'There''s nothing to refund yet' using errcode = 'P0001', hint = 'unpaid'; end if;
  if p_cents is null or p_cents < 1 then raise exception 'That isn''t a refund' using errcode = '22023', hint = 'amount'; end if;
  if p_cents > private.shop_left(p_order) then raise exception 'That''s more than is left on this order' using errcode = 'P0001', hint = 'amount'; end if;
  insert into private.shop_refunds (order_id, cents, note, made_by, reason, request_id) values (p_order, p_cents, btrim(p_note), auth.uid(), p_reason, p_request);
  return p_cents;
end;
$$;
-- An item sent back is worth its price whatever we gave for a late order, up to what's left on the card.
do $$
declare
  v_src text := pg_get_functiondef('public.refund_same_day_items(uuid, jsonb, text)'::regprocedure);
begin
  if position('r.reason = ''item''' in v_src) = 0 then
    if position('where r.order_id = p_order), 0)' in v_src) = 0 or position('insert into private.shop_refunds' in v_src) = 0 then raise exception 'refund_same_day_items is not the version this migration knows'; end if;
    v_src := replace(v_src, 'where r.order_id = p_order), 0)', 'where r.order_id = p_order and r.reason = ''item''), 0)');
    v_src := replace(v_src, '  insert into private.shop_refunds', E'  v_back := least(v_back, private.shop_left(p_order));\n  if v_back < 1 then raise exception ''Everything on this order has gone back already'' using errcode = ''P0001'', hint = ''amount''; end if;\n  insert into private.shop_refunds');
    execute v_src;
  end if;
end;
$$;

-- ── The room ───────────────────────────────────────────────
/* When a stop is due. The same times the late alerts use: a pickup's own window, and 6 PM for everything else. */
create or replace function private.stop_due(s public.stops)
returns timestamptz language sql stable security definer set search_path = public
as $$
  select case
    when exists (select 1 from public.jobs j where j.order_id = s.order_id and j.mode = 'on_demand') then null
    when s.kind = 'laundry_pickup' then (select (s.service_date + make_interval(mins => private.ops_pickup_window_end(o.scheduled_for))) at time zone 'America/Los_Angeles' from public.orders o where o.id = s.order_id)
    else (s.service_date + time '18:00') at time zone 'America/Los_Angeles' end;
$$;
create or replace function public.ops_room()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_today date := private.oc_now()::date;
  v_etas jsonb := '{}';
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if not private.switch_on('ops_room', auth.uid()) then return jsonb_build_object('on', false); end if;
  if to_regclass('public.route_plan_stops') is not null then
    execute 'select coalesce(jsonb_object_agg(s.stop_id, s.eta_min + coalesce(s.wait_min, 0)), ''{}'') from public.route_plan_stops s join public.route_plans p on p.id = s.plan_id where p.service_date = $1 and p.computed_at > now() - interval ''45 minutes'' and s.stop_id is not null' into v_etas using v_today;
  end if;
  return jsonb_build_object('on', true, 'now', now(), 'amber_minutes', coalesce((select (a.value ->> 'amber_minutes')::integer from public.app_settings a where a.key = 'ops_room'), 45),
    -- Still open today, or left open from before.
    'stops', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'status', s.status, 'name', s.customer_name, 'address', s.address_line, 'date', s.service_date, 'due_at', private.stop_due(s),
        'eta_at', case when s.service_date = v_today and v_etas ? s.id::text then (v_today + make_interval(mins => round((v_etas ->> s.id::text)::numeric)::integer)) at time zone 'America/Los_Angeles' end,
        'order_id', s.order_id, 'shop_order_id', s.shop_order_id, 'driver_id', s.assigned_driver_id, 'driver', d.full_name, 'phone', c.phone, 'arrived_at', s.arrived_at,
        'on_demand', exists (select 1 from public.jobs j where j.order_id = s.order_id and j.mode = 'on_demand'),
        'ready', case when s.kind = 'laundry_return' then not exists (select 1 from public.bags b where b.order_id = s.order_id and public.bag_custody_rank(b.custody) < public.bag_custody_rank('ready')) end) order by private.stop_due(s) nulls first, s.id)
      from public.stops s left join public.profiles d on d.id = s.assigned_driver_id left join public.orders o on o.id = s.order_id left join public.shop_orders x on x.id = s.shop_order_id left join public.profiles c on c.id = coalesce(o.user_id, x.user_id)
      where s.status in ('pending', 'enroute') and s.service_date between v_today - 7 and v_today), '[]'),
    -- Store orders nobody has bought yet. They have no stops.
    'to_buy', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', p.full_name, 'due_at', o.confirm_by, 'started', o.ops_started_at is not null, 'date', o.deliver_on, 'phone', p.phone,
        'stores', (select string_agg(t.store_name, ', ' order by t.store_name) from public.shop_order_stores t where t.order_id = o.id)) order by o.confirm_by)
      from public.shop_orders o join private.shop_payments y on y.order_id = o.id left join public.profiles p on p.id = o.user_id where o.kind = 'same_day' and o.state = 'placed' and y.status = 'held'), '[]'),
    'reports', coalesce((select jsonb_agg(to_jsonb(q) - 'user_id' || jsonb_build_object('refundable_cents', case when q.order_id is not null then (select coalesce(sum(f.cents), 0) from private.refundable(q.order_id) f) when q.shop_order_id is not null then private.shop_left(q.shop_order_id) else 0 end,
        'refunds', coalesce((select jsonb_agg(jsonb_build_object('cents', f.amount_cents, 'reason', f.reason, 'status', f.status, 'by', a.full_name, 'at', f.created_at) order by f.created_at) from private.order_refunds f left join public.profiles a on a.id = f.decided_by where f.order_id = q.order_id),
          (select jsonb_agg(jsonb_build_object('cents', f.cents, 'reason', f.reason, 'status', f.status, 'by', a.full_name, 'at', f.created_at) order by f.created_at) from private.shop_refunds f left join public.profiles a on a.id = f.made_by where f.order_id = q.shop_order_id), '[]')) order by q.at)
      from (
        select c.id, 'customer' as source, c.issue as kind, c.details, c.photo_path, c.created_at as at, c.order_id, c.shop_order_id, c.user_id, p.full_name as name, p.phone,
          -- These two have their own answers, on Reports.
          c.issue = 'bag_count' or c.wants is not null as own_form
        from public.claims c left join public.profiles p on p.id = c.user_id where c.status <> 'resolved'
        union all
        select a.id, 'alert', a.kind, a.details, a.photo_path, a.created_at, a.order_id, a.shop_order_id, coalesce(o.user_id, x.user_id), coalesce(p.full_name, a.customer_name), p.phone, false
        from public.ops_alerts a left join public.orders o on o.id = a.order_id left join public.shop_orders x on x.id = a.shop_order_id left join public.profiles p on p.id = coalesce(o.user_id, x.user_id) where a.status = 'open') q), '[]'));
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.shop_left(uuid)', 'private.stop_due(public.stops)', 'public.note_branch_places(jsonb)', 'public.refund_same_day_amount(uuid, integer, text, text, uuid)', 'public.ops_room()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['note_branch_places(jsonb)', 'refund_same_day_amount(uuid, integer, text, text, uuid)', 'ops_room()'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
