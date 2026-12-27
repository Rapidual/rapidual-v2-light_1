-- What happens when two of the same thing arrive at once. scripts/race-chaos.py races every one of these with real connections.
-- Always on. Nothing here has a switch, a new table, or a new way in.

-- The same pickup sent twice, with a code, said "You already used that code" about itself.
create or replace function public.open_job_with_code(p_user uuid, p_address uuid, p_bags integer, p_bag_cents integer, p_seen_cents integer, p_client_request uuid, p_code text, p_handoff text DEFAULT 'in_person'::text, p_instructions text DEFAULT NULL::text, p_return_mode text DEFAULT 'scheduled'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v public.jobs;
  c jsonb;
  v_list integer; v_off integer;
begin
  perform private.server_only();
  -- One request of theirs at a time. The second copy of this tap waits, then finds the pickup the first one made.
  perform pg_advisory_xact_lock(hashtextextended('open_job:' || p_user::text, 0));
  select * into v from public.jobs where user_id = p_user and client_request_id = p_client_request;
  if v.id is not null then return to_jsonb(v); end if;
  -- One of theirs at a time, with this code or a scheduled pickup's.
  perform pg_advisory_xact_lock(hashtextextended('promo:' || p_user::text || ':' || upper(btrim(p_code)), 0));
  c := private.pickup_code(p_user, p_code, true);
  if c ->> 'say' is not null then raise exception '%', c ->> 'say' using errcode = 'P0001', hint = 'code'; end if;
  v_list := (public.quote_laundry_charge(p_bags) ->> 'amount_cents')::integer;
  v_off := (public.quote_laundry_charge(p_bags, c ->> 'priced') ->> 'discount_cents')::integer;
  if p_bag_cents is distinct from v_list - v_off then raise exception 'The price changed' using errcode = 'P0001', hint = 'price'; end if;
  v := public.open_job(p_user, p_address, p_bags, v_list, p_seen_cents + v_off, p_client_request, p_handoff, p_instructions, p_return_mode);
  update public.jobs set bag_cents = v_list - v_off, promo_code = c ->> 'priced' where id = v.id returning * into v;
  return to_jsonb(v);
end;
$$;

-- The same for a store order.
create or replace function public.open_same_day_order_with_code(p_user uuid, p_address uuid, p_items jsonb, p_seen_cents integer, p_request uuid, p_bundle boolean, p_branches jsonb, p_code text, p_door jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  c jsonb; r jsonb; v_off integer;
begin
  perform private.server_only();
  -- The second copy of this tap waits, then finds the order the first one made.
  perform pg_advisory_xact_lock(hashtextextended('open_shop_order:' || p_user::text, 0));
  if exists (select 1 from public.shop_orders o where o.user_id = p_user and o.client_request_id = p_request) then return public.open_same_day_order(p_user, p_address, p_items, p_seen_cents, p_request, p_bundle, p_branches, p_door); end if;
  c := private.store_code(p_user, p_code, (private.price_same_day(p_user, p_address, p_items, p_bundle, p_branches) ->> 'delivery_cents')::integer, true);
  if c ->> 'say' is not null then raise exception '%', c ->> 'say' using errcode = 'P0001', hint = 'code'; end if;
  v_off := (c ->> 'off_cents')::integer;
  r := public.open_same_day_order(p_user, p_address, p_items, p_seen_cents + v_off, p_request, p_bundle, p_branches, p_door);
  -- Before anyone else can see it. What's held, charged, and shown on the receipt all come from the order.
  update public.shop_orders set delivery_cents = delivery_cents - v_off, delivery_off_cents = v_off, promo_code = c ->> 'priced' where id = (r ->> 'order_id')::uuid;
  update private.shop_payments set held_cents = held_cents - v_off where id = (r ->> 'payment_id')::uuid;
  return r || jsonb_build_object('held_cents', (r ->> 'held_cents')::integer - v_off);
end;
$$;

-- A customer answering just too late ended the question, and nobody told the buyer.
create or replace function public.answer_swap(p_offer uuid, p_yes boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  f public.shop_swap_offers;
  o public.shop_orders;
  i public.shop_order_items;
begin
  select x.* into f from public.shop_swap_offers x join public.shop_orders y on y.id = x.order_id and y.user_id = auth.uid() where x.id = p_offer;
  if f.id is null then raise exception 'That question is gone' using errcode = '42501'; end if;
  select * into o from public.shop_orders where id = f.order_id for update;
  select * into f from public.shop_swap_offers where id = p_offer for update;
  if f.status <> 'asked' or o.state <> 'placed' then return f.status; end if;
  if f.answer_by <= now() then
    update public.shop_swap_offers set status = 'expired', answered_at = now() where id = f.id;
    -- The same words the clock uses. Whichever gets here first, whoever's buying hears it once.
    if o.ops_by is not null then perform private.tell(o.ops_by, 'No answer about a swap', private.shop_code(o.id) || ': skip it, and buy the rest.', '/same-day', 'swap-answer-' || f.id); end if;
    return 'expired';
  end if;
  update public.shop_swap_offers set status = case when p_yes then 'approved' else 'skipped' end, answered_at = now() where id = f.id returning * into f;
  if f.status = 'approved' then
    select * into i from public.shop_order_items where id = f.item_id;
    insert into public.shop_order_items (order_id, store_id, chain_item_id, name, detail, image_path, price_cents, qty, replaces) values (f.order_id, i.store_id, f.chain_item_id, f.name, f.detail, f.image_path, f.price_cents, f.qty, i.id);
  end if;
  if o.ops_by is not null then
    perform private.tell(o.ops_by, 'They ' || case when f.status = 'approved' then 'said yes' else 'skipped it' end, private.shop_code(o.id) || ': ' || f.name, '/same-day', 'swap-answer-' || f.id);
  end if;
  return f.status;
end;
$$;

-- A refund the bank turned down, sent again after the money went back another way, could pass what was paid.
create or replace function public.retry_shop_refund(p_refund uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  r private.shop_refunds;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can refund' using errcode = '42501';
  end if;
  -- Whoever refunds this order waits here, so together they can't pass what's left. It may have gone back another way since.
  perform 1 from private.shop_payments p where p.order_id = (select x.order_id from private.shop_refunds x where x.id = p_refund) for update;
  select * into r from private.shop_refunds where id = p_refund for update;
  if r.status is distinct from 'failed' then return; end if;
  if r.cents > private.shop_left(r.order_id) then raise exception 'That''s more than is left on this order' using errcode = 'P0001', hint = 'said'; end if;
  update private.shop_refunds set status = 'new', attempt = attempt + 1, stripe_refund_id = null, failure = null where id = p_refund and status = 'failed';
end;
$$;

-- A question sent twice over bad signal was saved, and still said it failed.
create or replace function public.ask_order_help(p_id uuid, p_topic text, p_text text, p_request uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_order uuid := (select o.id from public.orders o where o.id = p_id and o.user_id = auth.uid());
  v_shop uuid := (select o.id from public.shop_orders o where o.id = p_id and o.user_id = auth.uid());
  v_id uuid;
begin
  if not private.switch_on('order_help', auth.uid()) then raise exception 'This isn''t open yet. Call us.' using errcode = 'P0001', hint = 'said'; end if;
  if v_order is null and v_shop is null then raise exception 'That order isn''t on your account.' using errcode = '42501', hint = 'said'; end if;
  if p_topic is null or p_topic not in ('laundry', 'concierge') or p_request is null then raise exception 'Pick what it''s about.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p_text, ''))) not between 2 and 1000 then raise exception 'Tell us a little more.' using errcode = '22023', hint = 'said'; end if;
  select c.id into v_id from public.claims c where c.user_id = auth.uid() and c.request_id = p_request;
  if v_id is not null then return v_id; end if;
  insert into public.claims (user_id, order_id, shop_order_id, issue, details, topic, request_id) values (auth.uid(), v_order, v_shop, 'other', btrim(p_text), p_topic, p_request)
    on conflict (user_id, request_id) where request_id is not null do nothing returning id into v_id;
  -- The same question, sent again before the first one finished.
  if v_id is null then return (select c.id from public.claims c where c.user_id = auth.uid() and c.request_id = p_request); end if;
  perform private.tell(p.id, case p_topic when 'laundry' then 'A question about laundry' else 'A message for the concierge' end, private.shop_code(p_id) || ': ' || left(btrim(p_text), 120), '/room', 'help-' || v_id || '-' || p.id) from public.profiles p where p.is_admin;
  return v_id;
end;
$$;
