-- On-demand pickup, part 4: holding the price on a card, then charging what's due.
--
-- These rows hang off the job, not the order. The hold is placed before there is an
-- order, and an order made for a driver who hands the job back is deleted. The
-- payments table stays for scheduled orders, one charge each, exactly as it was.
--
-- One rule decides every charge: due = total - what has already been taken. So a
-- retry, a second WashHQ count, or a crash halfway through can't charge twice.

create table if not exists public.job_charges (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete restrict,
  kind text not null check (kind in ('hold', 'difference')),
  -- hold: new, held, then captured or released. difference: new, then captured or failed.
  status text not null default 'new' check (status in ('new', 'held', 'captured', 'released', 'failed')),
  amount_cents integer not null check (amount_cents > 0),
  captured_cents integer not null default 0 check (captured_cents >= 0 and captured_cents <= amount_cents),
  stripe_payment_intent_id text unique,
  stripe_payment_method_id text,
  -- When Stripe lets the hold go on its own.
  capture_before timestamptz,
  failure text check (length(failure) <= 200),
  leased_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'captured') = (captured_cents > 0)),
  check (kind = 'hold' or status not in ('held', 'released')),
  check (kind = 'difference' or status <> 'failed')
);
create unique index if not exists job_charges_one_hold on public.job_charges (job_id) where kind = 'hold';
create unique index if not exists job_charges_one_open_difference on public.job_charges (job_id) where kind = 'difference' and status = 'new';
create index if not exists job_charges_job on public.job_charges (job_id, created_at);
create index if not exists job_charges_open_holds on public.job_charges (capture_before) where kind = 'hold' and status in ('new', 'held');
alter table public.job_charges enable row level security;
revoke all on table public.job_charges from public, anon, authenticated;
grant all on table public.job_charges to service_role;

/* The customer's receipt lines, and an admin's view. No Stripe ids. */
create or replace function public.job_receipt(p_job uuid)
returns table (kind text, status text, amount_cents integer, captured_cents integer, at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select c.kind, c.status, c.amount_cents, c.captured_cents, c.updated_at
  from public.job_charges c join public.jobs j on j.id = c.job_id
  where c.job_id = p_job and (j.user_id = auth.uid() or public.is_admin()) order by c.created_at;
$$;

create or replace function private.server_only()
returns void
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Payments are written by the server only' using errcode = '42501';
  end if;
end;
$$;

-- ── The hold ───────────────────────────────────────────────
/* The row comes before the call to Stripe, so its id can be the idempotency key. */
create or replace function public.start_job_hold(p_job uuid)
returns public.job_charges
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
  c public.job_charges;
begin
  perform private.server_only();
  select * into v from public.jobs where id = p_job and mode = 'on_demand' for update;
  if v.id is null then
    raise exception 'That pickup is gone' using errcode = '22023';
  end if;
  select * into c from public.job_charges where job_id = p_job and kind = 'hold';
  if c.id is null then
    if v.state <> 'requested' then
      raise exception 'That pickup has moved on' using errcode = 'P0001', hint = v.state::text;
    end if;
    insert into public.job_charges (job_id, kind, amount_cents) values (p_job, 'hold', v.bag_cents + v.trip_fee_cents + v.night_fee_cents) returning * into c;
  end if;
  return c;
end;
$$;

create or replace function public.attach_job_charge(p_charge uuid, p_intent text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  update public.job_charges set stripe_payment_intent_id = p_intent, updated_at = now()
  where id = p_charge and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);
  if not found then
    raise exception 'That charge already has a payment' using errcode = 'P0001';
  end if;
end;
$$;

/*
 * Stripe says the money is held. The search starts here and nowhere else. If the
 * customer canceled in the meantime, the hold is recorded and given back later.
 */
create or replace function public.job_hold_placed(p_intent text, p_amount integer, p_method text, p_capture_before timestamptz default null)
returns public.jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.job_charges;
  v public.jobs;
begin
  perform private.server_only();
  select j.* into v from public.jobs j join public.job_charges x on x.job_id = j.id where x.stripe_payment_intent_id = p_intent and x.kind = 'hold' for update of j;
  if v.id is null then
    raise exception 'No job has that hold' using errcode = '22023';
  end if;
  select * into c from public.job_charges where stripe_payment_intent_id = p_intent for update;
  if p_amount is distinct from c.amount_cents then
    raise exception 'The hold is for a different amount' using errcode = 'P0001', hint = 'amount';
  end if;
  if c.status = 'new' then
    update public.job_charges set status = 'held', stripe_payment_method_id = p_method,
      -- Stripe gives the real deadline on the charge. Without it, assume a day less than its usual seven.
      capture_before = coalesce(p_capture_before, now() + interval '6 days'), updated_at = now() where id = c.id;
  elsif c.status = 'held' and p_capture_before is not null then
    update public.job_charges set capture_before = p_capture_before where id = c.id;
  end if;
  if c.status in ('new', 'held') and v.state = 'requested' then
    v := public.confirm_job_hold(v.id);
  end if;
  return v;
end;
$$;

/* The card goes on the order as soon as there is one, so WashHQ's count can charge it. */
create or replace function private.job_card_to_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
begin
  -- The driver's tap makes the order, and the guard on orders undoes any payment
  -- field an app user writes. The card is the server's to write.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
  update public.orders o set stripe_payment_method_id = c.stripe_payment_method_id, payment_status = 'method_saved'
  from public.job_charges c
  where o.id = new.order_id and c.job_id = new.id and c.kind = 'hold' and c.stripe_payment_method_id is not null and o.stripe_payment_method_id is null;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true), set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  return null;
end;
$$;
drop trigger if exists jobs_card_to_order on public.jobs;
create trigger jobs_card_to_order after update of order_id on public.jobs for each row
  when (new.mode = 'on_demand' and new.order_id is not null and old.order_id is distinct from new.order_id) execute function private.job_card_to_order();

-- ── After WashHQ counts ────────────────────────────────────
/* Paid once what we've taken covers the total. */
create or replace function private.settle_job_order(p_order uuid, p_job uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.orders o set paid = true, payment_status = 'charged', payment_failed_at = null,
    stripe_payment_intent_id = coalesce(o.stripe_payment_intent_id, (select c.stripe_payment_intent_id from public.job_charges c where c.job_id = p_job and c.kind = 'hold'))
  where o.id = p_order and o.counted_at is not null and o.paid is not true
    and (select coalesce(sum(c.captured_cents), 0) from public.job_charges c where c.job_id = p_job) >= o.amount_cents;
  return found;
end;
$$;

/*
 * What to do next to collect for an order. Called again after every step until it
 * says "done". With a count, that count is saved first. Without one, it collects
 * what's still due on the last count.
 */
create or replace function public.next_job_charge(p_order uuid, p_count integer default null, p_bag_cents integer default null, p_per_bag numeric default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v public.jobs;
  h public.job_charges;
  d public.job_charges;
  v_total integer;
  v_taken integer;
begin
  perform private.server_only();
  select * into o from public.orders where id = p_order for update;
  select * into v from public.jobs where order_id = p_order and mode = 'on_demand' for update;
  if v.id is null then
    return jsonb_build_object('action', 'not_on_demand');
  end if;
  select coalesce(sum(c.captured_cents), 0) into v_taken from public.job_charges c where c.job_id = v.id;
  if o.paid then
    return jsonb_build_object('action', 'done', 'amount_cents', o.amount_cents, 'bag_count', o.bag_count);
  end if;
  if p_count is null then
    if o.counted_at is null then
      return jsonb_build_object('action', 'not_counted');
    end if;
    v_total := o.amount_cents;
  else
    if p_count not between 1 and 40 or p_bag_cents is null or p_bag_cents <= 0 then
      raise exception 'That count isn''t valid' using errcode = '22023';
    end if;
    v_total := p_bag_cents + v.trip_fee_cents + v.night_fee_cents;
  end if;
  if v_total < v_taken then
    return jsonb_build_object('action', 'refund_first', 'taken_cents', v_taken, 'bag_count', o.bag_count);
  end if;
  if p_count is not null then
    update public.orders set bag_count = p_count, per_bag_price = p_per_bag, amount_cents = v_total, counted_at = coalesce(counted_at, now()), payment_status = 'charging' where id = p_order;
  end if;

  select * into h from public.job_charges where job_id = v.id and kind = 'hold' for update;
  if h.status = 'held' then
    return jsonb_build_object('action', 'capture', 'charge_id', h.id, 'intent_id', h.stripe_payment_intent_id, 'amount_cents', least(v_total, h.amount_cents), 'job_id', v.id);
  end if;
  if v_taken >= v_total then
    perform private.settle_job_order(p_order, v.id);
    return jsonb_build_object('action', 'done', 'amount_cents', v_total, 'bag_count', coalesce(p_count, o.bag_count));
  end if;

  select * into d from public.job_charges where job_id = v.id and kind = 'difference' and status = 'new' for update;
  if d.id is not null and d.amount_cents <> v_total - v_taken then
    if d.stripe_payment_intent_id is not null then
      return jsonb_build_object('action', 'cancel_first', 'charge_id', d.id, 'intent_id', d.stripe_payment_intent_id);
    end if;
    update public.job_charges set status = 'failed', failure = 'recounted', updated_at = now() where id = d.id;
    d.id := null;
  end if;
  if d.id is null then
    insert into public.job_charges (job_id, kind, amount_cents) values (v.id, 'difference', v_total - v_taken) returning * into d;
  end if;
  update public.orders set payment_status = 'charging' where id = p_order and payment_status <> 'charging';
  return jsonb_build_object('action', 'charge', 'charge_id', d.id, 'intent_id', d.stripe_payment_intent_id, 'amount_cents', d.amount_cents, 'job_id', v.id,
    'user_id', o.user_id, 'method_id', coalesce(o.stripe_payment_method_id, h.stripe_payment_method_id));
end;
$$;

/* Money really taken, from our own call or from Stripe's webhook. Whichever is second changes nothing. */
create or replace function public.job_charge_captured(p_intent text, p_captured integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.job_charges;
  v public.jobs;
  v_order uuid;
  v_paid boolean := false;
begin
  perform private.server_only();
  select j.order_id into v_order from public.jobs j join public.job_charges x on x.job_id = j.id where x.stripe_payment_intent_id = p_intent;
  -- Order, then job, then charge. Everything that touches these locks them in that order.
  if v_order is not null then
    perform 1 from public.orders o where o.id = v_order for update;
  end if;
  select j.* into v from public.jobs j join public.job_charges x on x.job_id = j.id where x.stripe_payment_intent_id = p_intent for update of j;
  if v.id is null then
    raise exception 'No job has that payment' using errcode = '22023';
  end if;
  select * into c from public.job_charges where stripe_payment_intent_id = p_intent for update;
  if c.status = 'captured' then
    if c.captured_cents <> p_captured then
      raise exception 'Stripe took a different amount than we recorded' using errcode = 'P0001', hint = 'amount';
    end if;
  else
    if p_captured is null or p_captured <= 0 or p_captured > c.amount_cents then
      raise exception 'Stripe took an amount we never asked for' using errcode = 'P0001', hint = 'amount';
    end if;
    update public.job_charges set status = 'captured', captured_cents = p_captured, failure = null, leased_until = null, updated_at = now() where id = c.id;
  end if;
  if v.order_id is not null then
    v_paid := private.settle_job_order(v.order_id, v.id);
  end if;
  return jsonb_build_object('job_id', v.id, 'order_id', v.order_id, 'became_paid', v_paid);
end;
$$;

/* A hold given back, or one Stripe let go. */
create or replace function public.job_hold_released(p_charge uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  update public.job_charges set status = 'released', failure = left(p_reason, 200), leased_until = null, updated_at = now()
  where id = p_charge and kind = 'hold' and status in ('new', 'held');
end;
$$;

/* The second charge didn't go through. The first one stands, and the customer is asked for the rest. */
create or replace function public.job_difference_failed(p_charge uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order uuid;
begin
  perform private.server_only();
  select j.order_id into v_order from public.jobs j join public.job_charges c on c.job_id = j.id where c.id = p_charge;
  perform 1 from public.orders o where o.id = v_order for update;
  update public.job_charges set status = 'failed', failure = left(p_reason, 200), updated_at = now() where id = p_charge and kind = 'difference' and status = 'new';
  if found then
    update public.orders set payment_status = 'payment_needed', payment_failed_at = coalesce(payment_failed_at, now()) where id = v_order and paid is not true;
  end if;
end;
$$;

/* The scheduled-order ledger can't be used for an on-demand order. A second path to the same card is how people get charged twice. */
create or replace function private.refuse_job_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.jobs j where j.order_id = new.order_id and j.mode = 'on_demand') then
    raise exception 'An on-demand order is charged through its hold' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists payments_refuse_on_demand on public.payments;
create trigger payments_refuse_on_demand before insert on public.payments for each row execute function private.refuse_job_payment();

-- ── Giving holds back ──────────────────────────────────────
/*
 * Jobs that ended without bags and still hold money: canceled, or nobody took it.
 * The fee is what the customer agreed to when they canceled. Each row is leased for
 * two minutes, so two runs can't both work on it.
 */
create or replace function public.claim_job_holds(p_job uuid default null, p_limit integer default 20)
returns table (charge_id uuid, job_id uuid, intent_id text, fee_cents integer)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  -- Never reached Stripe, so there's nothing to give back.
  update public.job_charges c set status = 'released', failure = 'never placed', updated_at = now()
  from public.jobs j where j.id = c.job_id and c.kind = 'hold' and c.status = 'new' and c.stripe_payment_intent_id is null
    and j.state in ('canceled', 'expired') and c.created_at < now() - interval '10 minutes';
  return query
  update public.job_charges c set leased_until = now() + interval '2 minutes'
  from public.jobs j
  where j.id = c.job_id and c.id in (
    select x.id from public.job_charges x join public.jobs y on y.id = x.job_id
    where x.kind = 'hold' and x.status in ('new', 'held') and x.stripe_payment_intent_id is not null and y.state in ('canceled', 'expired')
      and (p_job is null or y.id = p_job) and (x.leased_until is null or x.leased_until <= now())
    order by x.created_at limit p_limit for update of x skip locked)
  returning c.id, c.job_id, c.stripe_payment_intent_id, case when j.state = 'canceled' then least(coalesce(j.cancel_fee_cents, 0), c.amount_cents) else 0 end;
end;
$$;

/* Every minute. Calls settle-job-holds only when there's a hold to give back. */
create or replace function public.job_holds_tick()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_body jsonb;
begin
  -- A hold about to run out, with bags nobody has counted. Someone has to look.
  if exists (select 1 from public.job_charges c join public.jobs j on j.id = c.job_id where c.kind = 'hold' and c.status = 'held' and c.capture_before < now() + interval '48 hours' and j.state not in ('canceled', 'expired')) then
    perform public.record_open_backend_error('job-holds', 'A card hold runs out within 48 hours and its bags are not counted');
  end if;
  if not exists (select 1 from public.job_charges c join public.jobs j on j.id = c.job_id where c.kind = 'hold' and c.status in ('new', 'held') and j.state in ('canceled', 'expired') and (c.leased_until is null or c.leased_until <= now())) then
    return 'nothing';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'job_holds_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'job_holds_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    perform public.record_open_backend_error('job-holds', 'Holds are waiting to be released, but job_holds_url or job_holds_secret is not set');
    return 'not_configured';
  end if;
  v_body := jsonb_build_object('requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(url := v_url, body := v_body, timeout_milliseconds := 30000,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-job-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')));
  return 'posted';
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['server_only()', 'job_card_to_order()', 'settle_job_order(uuid, uuid)', 'refuse_job_payment()'] loop
    execute format('revoke all on function private.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['start_job_hold(uuid)', 'attach_job_charge(uuid, text)', 'job_hold_placed(text, integer, text, timestamptz)', 'next_job_charge(uuid, integer, integer, numeric)',
    'job_charge_captured(text, integer)', 'job_hold_released(uuid, text)', 'job_difference_failed(uuid, text)', 'claim_job_holds(uuid, integer)', 'job_holds_tick()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  revoke all on function public.job_receipt(uuid) from public, anon;
  grant execute on function public.job_receipt(uuid) to authenticated;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron is not installed. Holds on canceled pickups will not be released on their own.';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'settle-job-holds';
  perform cron.schedule('settle-job-holds', '* * * * *', 'select public.job_holds_tick()');
end;
$$;
