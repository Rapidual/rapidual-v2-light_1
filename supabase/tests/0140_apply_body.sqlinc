-- Tips from a shared tracking link, really charged. Until now the page took a tip and nobody charged it.
--
-- Whoever has the link pays with their own card, once the driver has delivered. The server finds the order and the driver from the
-- link. Nothing the page sends can name either one. One tip an order, from a link or in the app. All of it is the driver's.
-- It goes in the same ledger as every other tip, so pay, payouts, the books, and the money watch already know about it.
--
-- It also puts back what 0133 took off the driver's pay screen by accident: stops and tips more than two days old.
--
-- Off with public_tracking_links. {"tips": false} in that setting turns off only the tips.
-- Safe to run twice. Rollback: supabase/rollbacks/0140_tracking_tips.sql

create table if not exists private.tracking_tips (
  id uuid primary key default gen_random_uuid(),
  -- The link's id in order_tracking_tokens, which can go. The tip stays, because the driver was paid.
  token_id uuid,
  order_id uuid not null,
  order_kind text not null check (order_kind in ('laundry', 'retail', 'shop')),
  stop_id uuid not null,
  driver_id uuid not null,
  amount_cents integer not null check (amount_cents between 100 and 10000),
  -- new: we're asking Stripe. action: the bank wants to check with them. duplicate: paid after another one was, so it goes back.
  status text not null default 'new' check (status in ('new', 'action', 'processing', 'paid', 'failed', 'canceled', 'duplicate')),
  -- One per tap. The same tap again is the same tip.
  attempt uuid not null,
  confirmation text not null check (confirmation ~ '^ctoken_[A-Za-z0-9_]{5,200}$'),
  stripe_payment_intent_id text unique check (stripe_payment_intent_id ~ '^pi_[A-Za-z0-9_]{3,255}$'),
  refunded_cents integer not null default 0 check (refunded_cents >= 0),
  refunded_at timestamptz,
  -- To stop someone trying cards. A hash, and gone after a week.
  ip_hash text check (length(ip_hash) <= 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz,
  check ((status = 'paid') = (paid_at is not null)),
  check (status not in ('paid', 'duplicate') or stripe_payment_intent_id is not null)
);
-- One at a time, and one ever.
create unique index if not exists tracking_tips_one on private.tracking_tips (order_id) where status in ('new', 'action', 'processing', 'paid');
create unique index if not exists tracking_tips_tap on private.tracking_tips (order_id, attempt);
create index if not exists tracking_tips_token on private.tracking_tips (token_id, created_at desc);
create index if not exists tracking_tips_ip on private.tracking_tips (ip_hash, created_at desc) where ip_hash is not null;
create index if not exists tracking_tips_driver on private.tracking_tips (driver_id, paid_at desc);
alter table private.tracking_tips enable row level security;
revoke all on table private.tracking_tips from public, anon, authenticated;
comment on table private.tracking_tips is 'Tips paid from a tracking link. No name, card, or address of who paid: Stripe has those.';

create or replace function private.link_tips_on()
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((select coalesce((s.value -> 'enabled')::boolean, false) and coalesce((s.value -> 'tips')::boolean, true) from public.app_settings s where s.key = 'public_tracking_links'), false) $$;

/* Who a tip for this order goes to: the driver who finished the last stop. Nothing until it's delivered, or once the account is gone. */
create or replace function private.link_tip_for(p_order uuid, p_kind text)
returns table (stop_id uuid, driver_id uuid) language sql stable security definer set search_path = public
as $$
  select s.id, s.assigned_driver_id from public.stops s
  where s.status = 'completed' and s.assigned_driver_id is not null and case p_kind
    when 'laundry' then s.kind = 'laundry_return' and s.order_id = p_order and exists (select 1 from public.orders o where o.id = p_order and o.stage = 'delivered' and o.user_id is not null)
    when 'shop' then s.kind = 'retail_dropoff' and s.shop_order_id = p_order and exists (select 1 from public.shop_orders o where o.id = p_order and o.delivery = 'delivered' and o.user_id is not null)
    when 'retail' then s.kind = 'retail_dropoff' and s.retail_order_id = p_order and exists (select 1 from public.retail_orders o where o.id = p_order and o.status = 'delivered' and o.user_id is not null) else false end
  order by s.completed_at desc nulls last limit 1;
$$;

/* What the page shows. The amount only to the link that paid it: someone else's tip is their own business. */
create or replace function public.tracking_tip_state(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  k public.order_tracking_tokens;
  t private.tracking_tips;
begin
  perform private.server_only();
  select * into k from public.order_tracking_tokens where id = p_token;
  if k.id is null then return jsonb_build_object('state', 'off'); end if;
  select * into t from private.tracking_tips x where x.order_id = k.order_id and x.status in ('new', 'action', 'processing', 'paid');
  -- A receipt stays up, even with tips turned off since.
  if t.status = 'paid' then return jsonb_build_object('state', 'paid') || case when t.token_id = p_token then jsonb_build_object('amount_cents', t.amount_cents, 'paid_at', t.paid_at, 'ref', upper(left(replace(t.id::text, '-', ''), 8))) else '{}' end; end if;
  if not private.link_tips_on() then return jsonb_build_object('state', 'off'); end if;
  if k.order_kind = 'laundry' and exists (select 1 from public.orders o where o.id = k.order_id and o.tip_cents > 0) then return jsonb_build_object('state', 'paid'); end if;
  if not exists (select 1 from private.link_tip_for(k.order_id, k.order_kind)) then return jsonb_build_object('state', 'off'); end if;
  if t.id is not null and t.updated_at > now() - interval '15 minutes' then return jsonb_build_object('state', 'busy') || case when t.token_id = p_token then jsonb_build_object('tip_id', t.id, 'amount_cents', t.amount_cents) else '{}' end; end if;
  return jsonb_build_object('state', 'open');
end;
$$;

/*
 * Before Stripe is asked for anything. It checks the link again, finds the driver, and saves the one place this order has.
 *   create, resume: go on with this row. resume is the same tap again.   look: an older one never finished. Ask Stripe about it first.
 *   busy, paid, closed, expired, amount, limit, invalid: stop, and say why.
 */
create or replace function public.reserve_tracking_tip(p_token_hash text, p_ip_hash text, p_attempt uuid, p_cents integer, p_confirmation text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  k public.order_tracking_tokens;
  t private.tracking_tips;
  g record;
  o public.orders;
begin
  perform private.server_only();
  if p_attempt is null or p_confirmation is null or p_confirmation !~ '^ctoken_[A-Za-z0-9_]{5,200}$' then return jsonb_build_object('code', 'invalid'); end if;
  if p_cents is null or p_cents not between 100 and 10000 then return jsonb_build_object('code', 'amount'); end if;
  if not private.link_tips_on() then return jsonb_build_object('code', 'closed'); end if;
  select * into k from public.order_tracking_tokens where token_hash = p_token_hash;
  if k.id is null or k.revoked_at is not null then return jsonb_build_object('code', 'invalid'); end if;
  if k.expires_at <= now() then return jsonb_build_object('code', 'expired'); end if;

  -- One at a time for this order. The app's own tip locks the laundry order too.
  perform pg_advisory_xact_lock(hashtextextended('tracking-tip:' || k.order_id, 0));
  if k.order_kind = 'laundry' then select * into o from public.orders where id = k.order_id for update; end if;
  -- The link could have gone while this waited: a deleted account takes its links.
  if not exists (select 1 from public.order_tracking_tokens where id = k.id and revoked_at is null) then return jsonb_build_object('code', 'invalid'); end if;

  select * into t from private.tracking_tips x where x.order_id = k.order_id and x.attempt = p_attempt;
  if t.id is not null then
    if t.token_id is distinct from k.id or t.amount_cents <> p_cents then return jsonb_build_object('code', 'invalid'); end if;
    return jsonb_build_object('code', case when t.status = 'paid' then 'paid' when t.status in ('failed', 'canceled', 'duplicate') then 'failed' else 'resume' end, 'mine', true, 'tip_id', t.id, 'cents', t.amount_cents, 'intent', t.stripe_payment_intent_id, 'confirmation', t.confirmation);
  end if;
  select * into t from private.tracking_tips x where x.order_id = k.order_id and x.status in ('new', 'action', 'processing', 'paid');
  if t.status = 'paid' then return jsonb_build_object('code', 'paid', 'mine', t.token_id is not distinct from k.id); end if;
  if t.id is not null then
    if t.updated_at > now() - interval '2 minutes' or t.status = 'processing' then return jsonb_build_object('code', 'busy'); end if;
    return jsonb_build_object('code', 'look', 'tip_id', t.id, 'cents', t.amount_cents, 'intent', t.stripe_payment_intent_id, 'confirmation', t.confirmation);
  end if;
  if o.tip_cents > 0 then return jsonb_build_object('code', 'paid', 'mine', false); end if;
  if o.tip_status = 'pending' and o.updated_at > now() - interval '15 minutes' then return jsonb_build_object('code', 'busy'); end if;

  select * into g from private.link_tip_for(k.order_id, k.order_kind);
  if g.driver_id is null then return jsonb_build_object('code', 'closed'); end if;
  -- Trying one card after another isn't tipping.
  update private.tracking_tips set ip_hash = null where ip_hash is not null and created_at < now() - interval '7 days';
  if (select count(*) from private.tracking_tips x where x.order_id = k.order_id and x.status in ('failed', 'canceled') and x.created_at > now() - interval '1 day') >= 5
    or (select count(*) from private.tracking_tips x where x.ip_hash = left(p_ip_hash, 64) and x.status in ('failed', 'canceled') and x.created_at > now() - interval '1 day') >= 8
    or (select count(*) from private.tracking_tips x where x.ip_hash = left(p_ip_hash, 64) and x.created_at > now() - interval '1 day') >= 20 then return jsonb_build_object('code', 'limit'); end if;

  insert into private.tracking_tips (token_id, order_id, order_kind, stop_id, driver_id, amount_cents, attempt, confirmation, ip_hash)
  values (k.id, k.order_id, k.order_kind, g.stop_id, g.driver_id, p_cents, p_attempt, p_confirmation, left(p_ip_hash, 64)) returning * into t;
  return jsonb_build_object('code', 'create', 'mine', true, 'tip_id', t.id, 'cents', t.amount_cents, 'intent', null, 'confirmation', t.confirmation);
end;
$$;

/*
 * What Stripe said. Our function, the page's second look, and Stripe's own message all come here, in any order and more than once.
 * Only Stripe's "succeeded" pays anyone. "refund" means this one was paid after another, and the money has to go back.
 */
create or replace function public.settle_tracking_tip(p_tip uuid, p_intent text, p_status text, p_cents integer default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  t private.tracking_tips;
  v_new text := case p_status when 'succeeded' then 'paid' when 'processing' then 'processing' when 'requires_action' then 'action' when 'canceled' then 'canceled' when 'requires_payment_method' then 'failed' when 'failed' then 'failed' end;
begin
  perform private.server_only();
  if v_new is null then raise exception 'Unknown status' using errcode = '22023'; end if;
  select * into t from private.tracking_tips where id = p_tip or (p_tip is null and stripe_payment_intent_id = p_intent);
  if t.id is null then return jsonb_build_object('code', 'unknown'); end if;
  perform pg_advisory_xact_lock(hashtextextended('tracking-tip:' || t.order_id, 0));
  select * into t from private.tracking_tips where id = t.id for update;
  if p_intent is not null and t.stripe_payment_intent_id is not null and t.stripe_payment_intent_id <> p_intent then raise exception 'That payment is for another tip' using errcode = '22023'; end if;
  if v_new = 'paid' and (p_intent is null or p_cents is distinct from t.amount_cents) then raise exception 'Stripe took % and the tip is %', p_cents, t.amount_cents using errcode = '22023'; end if;

  -- Paid is the end. A message that comes late can't undo it.
  if t.status = 'paid' then return jsonb_build_object('code', 'paid', 'tip_id', t.id, 'cents', t.amount_cents, 'paid_at', t.paid_at, 'ref', upper(left(replace(t.id::text, '-', ''), 8))); end if;
  if t.status = 'duplicate' then return jsonb_build_object('code', case when t.refunded_cents > 0 then 'refunded' else 'refund' end, 'tip_id', t.id, 'intent', t.stripe_payment_intent_id); end if;
  if v_new = 'paid' and (exists (select 1 from private.tracking_tips x where x.order_id = t.order_id and x.id <> t.id and x.status = 'paid') or (t.order_kind = 'laundry' and exists (select 1 from public.orders o where o.id = t.order_id and o.tip_cents > 0))) then
    update private.tracking_tips set status = 'duplicate', stripe_payment_intent_id = p_intent, updated_at = now() where id = t.id;
    return jsonb_build_object('code', 'refund', 'tip_id', t.id, 'intent', p_intent);
  end if;
  -- One we gave up on went through after all. Whichever is still trying has to wait its turn, and will find this one paid.
  if v_new = 'paid' then update private.tracking_tips set status = 'canceled', updated_at = now() where order_id = t.order_id and id <> t.id and status in ('new', 'action', 'processing'); end if;
  -- And a late "still working on it" can't reopen one that ended.
  if t.status in ('failed', 'canceled') and v_new <> 'paid' then return jsonb_build_object('code', 'failed', 'tip_id', t.id); end if;

  update private.tracking_tips set status = v_new, stripe_payment_intent_id = coalesce(stripe_payment_intent_id, p_intent), updated_at = now(), paid_at = case when v_new = 'paid' then now() end where id = t.id returning * into t;
  if v_new = 'paid' then
    insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at) values (t.driver_id, 'tip', t.amount_cents, 'linktip:' || t.id, t.paid_at) on conflict (source) do nothing;
    return jsonb_build_object('code', 'paid', 'tip_id', t.id, 'cents', t.amount_cents, 'paid_at', t.paid_at, 'ref', upper(left(replace(t.id::text, '-', ''), 8)));
  end if;
  return jsonb_build_object('code', case v_new when 'canceled' then 'failed' else v_new end, 'tip_id', t.id);
end;
$$;

/* For the page's second look, after the bank's check. Only for the link that started it. */
create or replace function public.tracking_tip_to_check(p_token_hash text, p_tip uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  perform private.server_only();
  return (select jsonb_build_object('tip_id', t.id, 'status', t.status, 'intent', t.stripe_payment_intent_id, 'cents', t.amount_cents, 'confirmation', t.confirmation)
    from private.tracking_tips t join public.order_tracking_tokens k on k.id = t.token_id where t.id = p_tip and k.token_hash = p_token_hash and k.revoked_at is null);
end;
$$;

/* How much of one has gone back, from Stripe. False when the payment isn't one of these. Null only asks. The driver keeps a tip they've earned: a refund is ours to pay. */
create or replace function public.tracking_tip_refunded(p_intent text, p_refunded integer)
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  perform private.server_only();
  if p_refunded is null then return exists (select 1 from private.tracking_tips where stripe_payment_intent_id = p_intent); end if;
  update private.tracking_tips set refunded_cents = least(greatest(p_refunded, 0), amount_cents), refunded_at = case when p_refunded > 0 then coalesce(refunded_at, now()) end, updated_at = now() where stripe_payment_intent_id = p_intent;
  return found;
end;
$$;

/* A driver's tips from links, in the shape the pay screen already reads. */
create or replace function public.my_link_tips(p_from date, p_to date)
returns table (order_id uuid, bucket_date date, route_date date, city text, status text, charged_cents integer, pending_cents integer, display_cents integer, charged_at timestamptz, note text, detail text, stop_id uuid, stop_kind text, seq integer)
language sql stable security definer set search_path = public
as $$
  select t.order_id, d.day, s.service_date, null::text, 'charged', t.amount_cents, 0, t.amount_cents, t.paid_at,
    case when s.service_date is distinct from d.day then 'Tip from ' || to_char(s.service_date, 'Dy, Mon FMDD') end, null::text, t.stop_id, s.kind::text, s.seq
  from private.tracking_tips t cross join lateral (select (t.paid_at at time zone 'America/Los_Angeles')::date as day) d left join public.stops s on s.id = t.stop_id
  where t.driver_id = auth.uid() and t.status = 'paid' and d.day between p_from and p_to;
$$;

-- ── Everything that already counts tips ────────────────────
/* Changes one line of a function that's already here, and stops if it isn't the one this file knows. */
create or replace function private.swap_line(p_fn regprocedure, p_was text, p_new text)
returns void language plpgsql set search_path = public
as $$
declare
  v_src text := pg_get_functiondef(p_fn);
begin
  if position(p_new in v_src) > 0 then return; end if;
  if (length(v_src) - length(replace(v_src, p_was, ''))) / length(p_was) <> 1 then raise exception '% is not the version this migration knows', p_fn; end if;
  execute replace(v_src, p_was, p_new);
end;
$$;
revoke all on function private.swap_line(regprocedure, text, text) from public, anon, authenticated;

do $do$ begin
-- The app's tip and the link's are one tip.
perform private.swap_line('public.reserve_order_tip(uuid, uuid, integer)', '  if v.stripe_payment_method_id is null then
    return jsonb_build_object(''ok'', false, ''code'', ''no_card'');',
'  if exists (select 1 from private.tracking_tips t where t.order_id = p_order and t.status = ''paid'') then
    return jsonb_build_object(''ok'', false, ''code'', ''already_tipped'', ''amount_cents'', (select t.amount_cents from private.tracking_tips t where t.order_id = p_order and t.status = ''paid''));
  end if;
  if exists (select 1 from private.tracking_tips t where t.order_id = p_order and t.status in (''new'', ''action'', ''processing'') and t.updated_at > now() - interval ''15 minutes'') then
    return jsonb_build_object(''ok'', false, ''code'', ''amount_reserved'');
  end if;
  if v.stripe_payment_method_id is null then
    return jsonb_build_object(''ok'', false, ''code'', ''no_card'');');
-- The driver's pay screen. A finished stop closes to its driver after 48 hours (0133), so nobody keeps a customer's address. It took the
-- stop's count and its tip off their pay too. These two read past that now, for the driver's own stops only, with a customer's name only
-- while the stop is still open to them. What anyone calls stays as it was.
if to_regprocedure('public.my_pay_days(date, date)') is null then
execute replace(replace(pg_get_functiondef('public.driver_attributed_tips(date, date)'::regprocedure), 'public.driver_attributed_tips(', 'public.my_tip_lines('), ' STABLE
 SET search_path', ' STABLE SECURITY DEFINER
 SET search_path');
execute replace(replace(pg_get_functiondef('public.driver_earnings(date, date)'::regprocedure), 'public.driver_earnings(', 'public.my_pay_days('), ' STABLE
 SET search_path', ' STABLE SECURITY DEFINER
 SET search_path');
perform private.swap_line('public.my_tip_lines(date, date)', '      else p.route_date
    end between p_from and p_to
', '      else p.route_date
    end between p_from and p_to
  union all select * from public.my_link_tips(p_from, p_to)
');
perform private.swap_line('public.my_pay_days(date, date)', '      s.customer_name,
', '      case when private.stop_is_fresh(s.status, s.completed_at, s.service_date) then s.customer_name end as customer_name,
');
execute replace(pg_get_functiondef('public.driver_attributed_tips(date, date)'::regprocedure), (select prosrc from pg_proc where oid = 'public.driver_attributed_tips(date, date)'::regprocedure), ' select * from public.my_tip_lines(p_from, p_to) ');
execute replace(pg_get_functiondef('public.driver_earnings(date, date)'::regprocedure), (select prosrc from pg_proc where oid = 'public.driver_earnings(date, date)'::regprocedure), ' select public.my_pay_days(p_from, p_to) ');
end if;
if not (select bool_and(prosecdef) from pg_proc where oid in ('public.my_tip_lines(date, date)'::regprocedure, 'public.my_pay_days(date, date)'::regprocedure)) then raise exception 'The pay screen''s functions are not the version this migration knows'; end if;
revoke all on function public.my_tip_lines(date, date), public.my_pay_days(date, date) from public, anon;
grant execute on function public.my_tip_lines(date, date), public.my_pay_days(date, date) to authenticated, service_role;
-- The books, and what Stripe kept of it.
perform private.swap_line('private.money_in()', 'where o.tip_status = ''charged'' and o.tip_cents > 0
', 'where o.tip_status = ''charged'' and o.tip_cents > 0
  union all
  select t.stripe_payment_intent_id, ''tip'', t.order_id, null, null, t.amount_cents, t.paid_at from private.tracking_tips t where t.status = ''paid''
');
perform private.swap_line('private.order_profit(date, date)', '(d.kind = ''store'' and m.shop_order_id = d.id) cross join lateral private.fee_for', '(d.kind = ''store'' and (m.shop_order_id = d.id or (m.kind = ''tip'' and m.order_id = d.id))) cross join lateral private.fee_for');
perform private.swap_line('private.order_profit(date, date)', 'case when w.tip_status = ''charged'' then w.tip_cents else 0 end as tip', '(case when w.tip_status = ''charged'' then w.tip_cents else 0 end + (select coalesce(sum(t.amount_cents), 0) from private.tracking_tips t where t.order_id = w.id and t.status = ''paid''))::integer as tip');
perform private.swap_line('private.order_profit(date, date)', 's.captured_cents, 0, s.amount_refunded', 's.captured_cents, (select coalesce(sum(t.amount_cents), 0) from private.tracking_tips t where t.order_id = s.id and t.status = ''paid'')::integer, s.amount_refunded');
perform private.swap_line('private.book_lines(date, date)', '    -- What drivers earned, and what we sent them.
', '    union all select (t.refunded_at at time zone ''America/Los_Angeles'')::date, ''refund-tip:'' || t.id, private.shop_code(t.order_id), a.account, t.refunded_cents * a.sign, ''A tip we gave back. The driver kept theirs'' from private.tracking_tips t cross join (values (''Refunds: tips'', 1), (''Stripe clearing'', -1)) a(account, sign) where t.status = ''paid'' and t.refunded_cents > 0
    -- What drivers earned, and what we sent them.
');
-- The money watch asks Stripe about these too.
perform private.swap_line('private.our_payments()', 'and o.stripe_tip_payment_intent_id is not null;', 'and o.stripe_tip_payment_intent_id is not null
  union all
  select t.stripe_payment_intent_id, ''tip'', case when t.order_kind = ''laundry'' then t.order_id end, null, case when t.status = ''paid'' then ''captured'' when t.status in (''new'', ''action'', ''processing'') then ''charging'' else ''failed'' end, t.amount_cents, false, coalesce(t.paid_at, t.created_at), null, t.id
    from private.tracking_tips t where t.stripe_payment_intent_id is not null and not (t.status = ''duplicate'' and t.refunded_cents > 0);');
end $do$;
drop function private.swap_line(regprocedure, text, text);

revoke all on function private.link_tips_on(), private.link_tip_for(uuid, text), public.tracking_tip_state(uuid), public.reserve_tracking_tip(text, text, uuid, integer, text), public.settle_tracking_tip(uuid, text, text, integer), public.tracking_tip_to_check(text, uuid), public.tracking_tip_refunded(text, integer), public.my_link_tips(date, date) from public, anon, authenticated;
grant execute on function public.tracking_tip_state(uuid), public.reserve_tracking_tip(text, text, uuid, integer, text), public.settle_tracking_tip(uuid, text, text, integer), public.tracking_tip_to_check(text, uuid), public.tracking_tip_refunded(text, integer) to service_role;
grant execute on function public.my_link_tips(date, date) to authenticated, service_role;
