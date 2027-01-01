#!/usr/bin/env python3
"""Real connections, all at once, against the LOCAL database.

Phones tap twice, drop their signal and try again. Two drivers and two buyers reach for the same thing. Stripe sends an
event twice, or late. Each race here runs many rounds, and what has to be true afterward is checked every time.

Needs a fresh local database, and leaves its rows behind, so reset after:
  supabase db reset --local && python3 scripts/race-chaos.py
ROUNDS=30 runs more of each. --only code,swap picks some.
"""
import json, os, random, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor

URL = os.environ.get("DB_URL", "postgresql://postgres:postgres@127.0.0.1:54322/postgres")
if not any(h in URL for h in ("@127.0.0.1:", "@localhost:")):
    sys.exit("This only runs against the local database.")
ROUNDS = int(os.environ.get("ROUNDS", "12"))
ONLY = next((a.split("=", 1)[-1] if "=" in a else sys.argv[i + 2] for i, a in enumerate(sys.argv[1:]) if a.startswith("--only")), None)
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed, failed = [], []


def psql(text, quiet=True):
    """The last line it said, and the error or None."""
    r = subprocess.run(["psql", URL, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-f", "-"], input=text, capture_output=True, text=True, cwd=os.path.join(HERE, "supabase/tests"))
    err = next((l.split("ERROR:", 1)[1].strip() for l in r.stderr.splitlines() if "ERROR:" in l), None)
    if err is None and r.returncode:
        err = r.stderr.strip() or "psql stopped"
    if err and not quiet:
        sys.exit(f"Setting up failed: {r.stderr[:600]}")
    return (r.stdout.strip().splitlines() or [""])[-1], err


def do(text):
    return psql(text, quiet=False)[0]


def server(call):
    return ("do $$ begin perform set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false), set_config('request.jwt.claim.role', 'service_role', false), set_config('request.jwt.claim.sub', '', false); end $$;", call)


def user(n, call):
    return (f"do $$ begin perform set_config('request.jwt.claims', json_build_object('sub', public.p({n}), 'role', 'authenticated')::text, false), set_config('request.jwt.claim.sub', public.p({n})::text, false), set_config('request.jwt.claim.role', 'authenticated', false); end $$; set role authenticated;", call)


def together(calls, spread_ms=0):
    """Every call in its own connection, let go at the same instant. Answers come back in the order they were given."""
    at = time.time() + 0.35 + len(calls) * 0.02
    late = [random.uniform(0, spread_ms / 1000) for _ in calls]
    def one(i):
        first, call = calls[i]
        return psql(f"{first}\nselect pg_sleep(greatest(0, {at + late[i]} - extract(epoch from clock_timestamp())));\n{call}")
    with ThreadPoolExecutor(len(calls)) as pool:
        return list(pool.map(one, range(len(calls))))


def race(name, says):
    def wrap(fn):
        if ONLY and name not in ONLY.split(","):
            return fn
        wrong = None
        for r in range(ROUNDS):
            wrong = fn(r)
            if wrong:
                break
        (failed if wrong else passed).append(name)
        print(f"{'FAIL' if wrong else 'PASS'}  {says} ({name}, {r + 1} of {ROUNDS})" + (f"\n      {wrong}" if wrong else ""), flush=True)
        return fn
    return wrap


def refused(answers, *fine):
    """Anything that went wrong for a reason a person wouldn't understand."""
    return next((e for _, e in answers if e and not any(f in e for f in fine)), None)


SETUP = r"""
\ir on_demand_fixture.sqlinc
-- People 1 to 7 are the fixture's. 101 on are customers with a door each.
create function public.p(n int) returns uuid language sql immutable as $$ select case when n < 100 then ('a5500000-0000-4000-8000-00000000000' || n)::uuid else ('c0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid end $$;
create function public.door(n int) returns uuid language sql immutable as $$ select ('d0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function public.x(k text, n int) returns uuid language sql immutable as $$ select md5(k || n)::uuid $$;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
  select '00000000-0000-0000-0000-000000000000', public.p(n), 'authenticated', 'authenticated', 'race-' || n || '@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false from generate_series(101, 900) n;
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) select public.door(n), public.p(n), 'Home', n || ' Test St', 'Newport Beach', 'CA', '92660', 33.62, -117.87 from generate_series(101, 900) n;
update public.profiles set is_admin = true where id = public.p(7);
update public.app_settings set value = value || '{"enabled": true}' where key in ('on_demand', 'partner_codes', 'ops_room', 'order_help', 'buyer_queue', 'autopilot', 'building_portal', 'public_tracking_links');
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key in ('shop', 'pickup_windows');
update public.app_settings set value = value || '{"enabled": true, "order_from": "00:00", "cutoff": "23:59:59", "minimum_cents": 100}' where key = 'same_day';
insert into public.chain_items (id, chain_id, sku, name, price_cents, product_url, image_path, status, image_source) select public.x('item', n), 'target', 'R-' || n, 'Thing ' || n, 1000, 'https://example.test/' || n, 'items/target/r' || n || '.png', 'live', 'https://example.test/' || n || '.png' from generate_series(1, 3) n;
update public.chains set status = 'live' where id = 'target';
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values (public.x('store', 1), 'target', 'Target', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live', now());
insert into public.store_hours (store_id, weekday, opens, closes) select public.x('store', 1), d, '00:00', '23:59:59' from generate_series(0, 6) d;
create function public.cart() returns jsonb language sql immutable as $$ select jsonb_build_array(jsonb_build_object('item_id', public.x('item', 1), 'qty', 1)) $$;
create function public.near() returns jsonb language sql immutable as $$ select jsonb_build_object('target', public.x('store', 1)) $$;
create function public.cents(p_bags int, p_code text default null) returns int language sql as $$ select (public.quote_laundry_charge(p_bags) ->> 'amount_cents')::int - coalesce((select (public.quote_laundry_charge(p_bags, c.priced) ->> 'discount_cents')::int from private.partner_codes c where c.code = p_code), 0) $$;
/* A pickup now, with a code or without, the way request-pickup asks for one. */
create function public.now_job(n int, k text, p_code text default null) returns jsonb language sql as $$
  select case when p_code is null then to_jsonb(public.open_job(public.p(n), public.door(n), 2, public.cents(2), public.cents(2) + 1499 + (public.on_demand_status(public.door(n)) ->> 'night_fee_cents')::int, public.x(k, n)))
    else public.open_job_with_code(public.p(n), public.door(n), 2, public.cents(2, p_code), public.cents(2, p_code) + 1499 + (public.on_demand_status(public.door(n)) ->> 'night_fee_cents')::int, public.x(k, n), p_code) end $$;
create function public.held(n int, p_code text) returns int language sql as $$ select case when p_code is null then (public.quote_same_day(public.p(n), public.door(n), public.cart(), false, public.near()) ->> 'hold_cents')::int
  else (public.quote_same_day(public.p(n), public.door(n), public.cart(), false, public.near()) ->> 'hold_cents')::int - 599 end $$;
create function public.shop_now(n int, k text, p_code text default null) returns text language sql as $$
  select case when p_code is null then public.open_same_day_order(public.p(n), public.door(n), public.cart(), public.held(n, null), public.x(k, n), false, public.near())
    else public.open_same_day_order_with_code(public.p(n), public.door(n), public.cart(), public.held(n, p_code), public.x(k, n), false, public.near(), p_code) end ->> 'order_id' $$;
create function public.sched(n int, p_code text) returns void language sql as $$
  insert into public.orders (user_id, address_id, stage, bag_count, scheduled_for, promo_code)
  select public.p(n), public.door(n), 'scheduled', 2, (min(d::date) + time '10:00') at time zone 'America/Los_Angeles', p_code from generate_series((now() at time zone 'America/Los_Angeles')::date + 1, (now() at time zone 'America/Los_Angeles')::date + 8, interval '1 day') d
  where extract(dow from d) = (select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660') $$;
/* A store order with its money held. */
create function public.paid(n int, k text, p_state text default 'placed', p_captured int default null) returns uuid language plpgsql as $$
declare v uuid := public.x(k, n);
begin
  insert into public.shop_orders (id, user_id, client_request_id, kind, state, placed_at, confirm_by, zip, line1, items_cents, delivery_cents, tax_bps, tax_cents, buffer_cents, deliver_on, handoff, final_items_cents, final_tax_cents)
    values (v, public.p(n), gen_random_uuid(), 'same_day', p_state, now(), now() + interval '30 minutes', '92660', '1 Test St', 2000, 599, 775, 155, 500, (now() at time zone 'America/Los_Angeles')::date, 'door', case when p_state = 'confirmed' then 2000 end, case when p_state = 'confirmed' then 155 end);
  insert into public.shop_order_stores (order_id, store_id, store_name, commission_bps, state) values (v, public.x('store', 1), 'Target', 0, case when p_state = 'confirmed' then 'confirmed' else 'waiting' end);
  insert into public.shop_order_items (id, order_id, store_id, chain_item_id, name, price_cents, qty) values (public.x(k || '-line', n), v, public.x('store', 1), public.x('item', 1), 'Thing 1', 1000, 2);
  insert into private.shop_payments (order_id, held_cents, status, stripe_payment_intent_id, captured_cents) values (v, 3254, case when p_captured is null then 'held' else 'captured' end, 'pi_' || k || n, coalesce(p_captured, 0));
  return v;
end $$;
create function public.x_job(n int) returns uuid language sql stable as $$ select id from public.jobs where user_id = public.p(n) limit 1 $$;
create function public.failed_refund(n int) returns uuid language sql stable security definer as $$ select id from private.shop_refunds where order_id = public.x('ref', n) and status = 'failed' limit 1 $$;
create function public.offer_of() returns uuid language sql stable security definer as $$ select id from public.route_offers where driver_id = auth.uid() order by expires_at desc limit 1 $$;
/* A pickup that's home, brought by driver 4, with two links to it. */
create function public.link(n int, k int) returns text language sql immutable as $$ select md5('a' || n || k) || md5('b' || n || k) $$;
create function public.home(n int) returns void language plpgsql as $$
begin
  set local session_replication_role = replica;
  insert into public.orders (id, user_id, address_id, stage, bag_count, per_bag_price, scheduled_for, paid, payment_status, amount_cents, counted_at, stripe_payment_method_id) values (public.x('home', n), public.p(n), public.door(n), 'delivered', 2, 7, now() - interval '2 days', true, 'charged', 1300, now(), 'pm_x');
  insert into public.stops (service_date, seq, kind, status, assigned_driver_id, order_id, address_line, completed_at) values ((now() at time zone 'America/Los_Angeles')::date, n, 'laundry_return', 'completed', public.p(4), public.x('home', n), '1 Test St', now());
  set local session_replication_role = origin;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true);
  perform public.issue_order_tracking_token(public.link(n, k), public.x('home', n), 'laundry', now() + interval '5 days') from generate_series(1, 2) k;
end $$;
create function public.link_tip(n int, k int, p_tap uuid) returns text language sql as $$ select public.reserve_tracking_tip(public.link(n, k), md5(random()::text), p_tap, 400, 'ctoken_race' || replace(p_tap::text, '-', '')) ->> 'code' $$;
create function public.tip_of(p_tap uuid) returns uuid language sql stable security definer as $$ select id from private.tracking_tips where attempt = p_tap $$;
/* Only this person has a pickup every week. */
create function public.weekly(n int) returns void language sql as $$
  update public.autopilots set active = false;
  insert into public.autopilots (user_id, address_id, weekday, starts, bags, card, agreed_to) select public.p(n), public.door(n), extract(dow from w.starts_at at time zone 'America/Los_Angeles')::int, (w.starts_at at time zone 'America/Los_Angeles')::time, 2, 'pm_test_1', 'Every week' from public.available_pickup_days(public.door(n), 14) w order by w.starts_at limit 1 $$;
"""


def main():
    if do("select to_regprocedure('public.t_user(int)') is not null") == "t":
        sys.exit("This ran here already. Reset the local database first: supabase db reset --local")
    do("begin;\n" + SETUP + "\ncommit;")
    who = iter(range(101, 900))
    many = lambda n: [next(who) for _ in range(n)]

    @race("tap", "Four copies of the same pickup, sent at once, are one pickup")
    def _(r):
        n, = many(1)
        got = together([server(f"select public.now_job({n}, 'tap') ->> 'id'") for _ in range(4)])
        made = do(f"select count(*) from public.jobs where user_id = public.p({n})")
        return refused(got) or (None if made == "1" and len({g for g, _ in got}) == 1 else f"{made} pickups, and the answers were {got}")

    @race("tap-code", "The same, with a code: nobody is told they already used it on this very pickup")
    def _(r):
        n, = many(1)
        if r == 0: do(as_admin("select public.make_code_with_delivery('TAPS', 'Taps', 'building', 15, null, false, null, null, 100)"))
        got = together([server(f"select public.now_job({n}, 'tapc', 'TAPS') ->> 'id'") for _ in range(4)])
        return refused(got) or (None if len({g for g, _ in got}) == 1 else f"the answers were {got}")

    @race("tap-shop", "Four copies of the same store order are one order and one hold, with a code or without")
    def _(r):
        n, code = many(1)[0], "'TAPS'" if r % 2 else "null"
        if r == 0: do(as_admin("select public.make_code_with_delivery('TAPS2', 'Taps', 'building', 15, null, false, null, null, 100)"))
        code = code.replace("TAPS", "TAPS2")
        got = together([server(f"select public.shop_now({n}, 'taps', {code})") for _ in range(4)])
        made = do(f"select count(*) || ' ' || count(p.id) from public.shop_orders o left join private.shop_payments p on p.order_id = o.id where o.user_id = public.p({n})")
        return refused(got) or (None if made == "1 1" and len({g for g, _ in got}) == 1 else f"orders and holds: {made}, and the answers were {got}")

    @race("limit", "Twelve people reach for the last 5 uses of a code, three ways, and exactly 5 get it")
    def _(r):
        code, them = f"LAST{r}", many(12)
        do(as_admin(f"select public.make_code_with_delivery('{code}', 'Last', 'building', 15, null, false, 5, null, 100)"))
        got = together([server(f"select public.now_job({n}, 'lim', '{code}')" if i % 3 == 0 else f"select public.shop_now({n}, 'lim', '{code}')" if i % 3 == 1 else f"select public.sched({n}, '{code}')") for i, n in enumerate(them)])
        uses = do(f"select private.code_uses(c.code, c.priced, null, null) from private.partner_codes c where c.code = '{code}'")
        return refused(got, "That code has been used up") or (None if uses == "5" and sum(e is None for _, e in got) == 5 else f"{uses} uses, {sum(e is None for _, e in got)} people")

    @race("own", "One person uses a code on a pickup now and a scheduled one at the same moment, and it counts once")
    def _(r):
        n, = many(1)
        if r == 0: do(as_admin("select public.make_code_with_delivery('OWN', 'Own', 'building', 15, null, false, null, null, 100)"))
        got = together([server(f"select public.now_job({n}, 'own', 'OWN')"), server(f"select public.sched({n}, 'OWN')"), server(f"select public.now_job({n}, 'own2', 'OWN')")])
        uses = do(f"select (select count(*) from public.jobs where user_id = public.p({n}) and promo_code = 'P15-OWN' and order_id is null) + (select count(*) from public.orders where user_id = public.p({n}) and promo_code = 'P15-OWN')")
        return refused(got, "You already used that code", "already have a pickup", "jobs_one_request") or (None if uses == "1" else f"used {uses} times")

    @race("swap", "Yes, no, and the clock running out land together: one answer, and the swap is in only if it was yes")
    def _(r):
        n, = many(1)
        do(f"select public.paid({n}, 'swap'); update public.shop_orders set ops_started_at = now(), ops_by = public.p(3) where id = public.x('swap', {n});"
           + server(f"insert into public.shop_swap_offers (id, order_id, item_id, chain_item_id, name, price_cents, qty, answer_by) values (public.x('ask', {n}), public.x('swap', {n}), public.x('swap-line', {n}), public.x('item', 2), 'Thing 2', 1000, 2, clock_timestamp() + interval '{520 + random.randint(-60, 60)} milliseconds')")[1])
        got = together([user(n, f"select public.answer_swap(public.x('ask', {n}), true)"), user(n, f"select public.answer_swap(public.x('ask', {n}), true)"), user(n, f"select public.answer_swap(public.x('ask', {n}), false)"), server("select public.same_day_tick()"), server("select pg_sleep(0.06); select public.same_day_tick()"),
                        user(3, f"select public.ops_clear_total(public.x('swap', {n}), public.x('store', 1), 2155)")], 90)
        now = do(f"select f.status || ' ' || (select count(*) from public.shop_order_items i where i.replaces = f.item_id) || ' ' || (select count(*) from public.notifications x where x.dedupe_key = 'swap-answer-' || f.id) from public.shop_swap_offers f where f.id = public.x('ask', {n})")
        saw = {g for g, e in got[:3] if e is None}
        return refused(got, "hasn't answered about a swap") or (None if now in ("approved 1 1", "skipped 0 1", "expired 0 1") and saw <= {now.split()[0]} else f"it's \"{now}\", and the customer was told {saw}")

    @race("ask", "Two buyers find the same thing out: each customer is asked once")
    def _(r):
        a, b = many(2)
        do("".join(f"select public.paid({n}, 'ask'); update public.shop_orders set ops_started_at = now(), ops_by = public.p(3) where id = public.x('ask', {n});" for n in (a, b)))
        lines = f"array[public.x('ask-line', {a}), public.x('ask-line', {b})]"
        got = together([user(k, f"select public.offer_swap_all({lines}, public.x('item', 2), 1000)") for k in (3, 7, 3)])
        n = do(f"select string_agg(c::text, ' ') from (select count(*) c from public.shop_swap_offers where order_id in (public.x('ask', {a}), public.x('ask', {b})) group by order_id) z")
        return refused(got) or (None if n == "1 1" else f"asked {n} times")

    @race("run", "Two buyers start the same six orders from opposite ends: each order has one buyer, and nobody's stuck")
    def _(r):
        them = many(6)
        do("".join(f"select public.paid({n}, 'run');" for n in them))
        ids = [f"public.x('run', {n})" for n in them]
        got = together([user(3, f"select public.start_run(array[{', '.join(ids)}])"), user(7, f"select public.start_run(array[{', '.join(reversed(ids))}])")])
        if refused(got): return refused(got)
        n = sum(json.loads(g)["started"] for g, _ in got)
        have = do(f"select count(*) from public.shop_orders where id in ({', '.join(ids)}) and ops_by is not null")
        return None if n == 6 and have == "6" else f"{n} said started, {have} have a buyer"

    @race("cancel", "The customer cancels as we start buying: it's one or the other, never a canceled order being bought")
    def _(r):
        n, = many(1)
        do(f"select public.paid({n}, 'can')")
        got = together([user(n, f"select public.cancel_shop_order(public.x('can', {n}))"), user(3, f"select public.ops_start_same_day(public.x('can', {n}))")], 12)
        now = do(f"select state || ' ' || (ops_started_at is not null) from public.shop_orders where id = public.x('can', {n})")
        return refused(got, "isn't secured", "already", "buying", "Call us") or (None if now in ("canceled false", "placed true") else f"it's \"{now}\"")

    @race("receipt", "A receipt is saved three times while someone cancels: charged for once, or canceled, never both")
    def _(r):
        n, = many(1)
        do(f"select public.paid({n}, 'rec'); update public.shop_orders set ops_started_at = now(), ops_by = public.p(3) where id = public.x('rec', {n}); update public.shop_order_stores set cleared_cents = 2155, cleared_at = now() where order_id = public.x('rec', {n})")
        log = f"select public.ops_log_receipt(public.x('rec', {n}), public.x('store', 1), jsonb_build_array(jsonb_build_object('id', public.x('rec-line', {n}), 'qty', 2, 'cents', 2000)), 155, 2155, '12-34', 'Rapidual')"
        got = together([user(3, log), user(3, log), user(3, log), user(7, f"select public.ops_cancel_same_day(public.x('rec', {n}))")], 15)
        now = do(f"select o.state || ' ' || t.state || ' ' || coalesce(o.final_items_cents::text, '-') from public.shop_orders o join public.shop_order_stores t on t.order_id = o.id where o.id = public.x('rec', {n})")
        if now not in ("confirmed confirmed 2000", "canceled waiting -"): return f"it's \"{now}\""
        # Money: six workers wake up at once. One takes it, and a late or repeated answer from Stripe changes nothing.
        steps = together([server("select coalesce(string_agg(action || ' ' || cents, ','), '') from public.claim_shop_payments() where order_id = " + f"public.x('rec', {n})")] * 6)
        if refused(steps): return refused(steps)
        took = [g for g, _ in steps if g]
        want = "capture 2754" if now.startswith("confirmed") else "cancel"
        if len(took) != 1 or not took[0].startswith(want): return f"{len(took)} workers took it: {took}"
        if not now.startswith("confirmed"): return None
        said = together([server(f"select public.shop_payment_captured('pi_rec{n}', 2754)")] * 4 + [server(f"select public.shop_hold_placed('pi_rec{n}', 3254)")])
        # A release that was already on its way when the money was taken.
        said += together([server(f"select public.shop_payment_released((select id from private.shop_payments where order_id = public.x('rec', {n})), 'late')")])
        end = do(f"select o.state || ' ' || o.payment_status || ' ' || p.status || ' ' || p.captured_cents from public.shop_orders o join private.shop_payments p on p.order_id = o.id where o.id = public.x('rec', {n})")
        return refused(said) or (None if end == "confirmed paid captured 2754" else f"it ended \"{end}\"")

    @race("hold", "Stripe's messages about one hold come twice and out of order: held once, looked for once")
    def _(r):
        n, = many(1)
        do(server("")[0] + f"select public.now_job({n}, 'hold'); select public.start_job_hold(public.x_job({n})); select public.attach_job_charge((select id from public.job_charges where job_id = public.x_job({n})), 'pi_hold{n}')")
        amount = do(f"select amount_cents from public.job_charges where stripe_payment_intent_id = 'pi_hold{n}'")
        got = together([server(f"select (public.job_hold_placed('pi_hold{n}', {amount}, 'pm_x')).state")] * 5 + [server(f"select public.job_charge_captured('pi_hold{n}', {amount})")], 20)
        # The money was taken. A "we're holding it" that arrives after that doesn't undo it, and neither does a late release.
        late = together([server(f"select (public.job_hold_placed('pi_hold{n}', {amount}, 'pm_x')).state"), server(f"select public.job_hold_released((select id from public.job_charges where stripe_payment_intent_id = 'pi_hold{n}'), 'late')")] * 2)
        end = do(f"select status || ' ' || captured_cents || ' ' || (select count(*) from public.job_events e where e.job_id = c.job_id and e.to_state = 'offering') from public.job_charges c where stripe_payment_intent_id = 'pi_hold{n}'")
        return refused(got + late) or (None if end.startswith(f"captured {amount} ") and end[-1] in "01" else f"it ended \"{end}\"")

    @race("event", "The same Stripe event eight times at once is worked on once")
    def _(r):
        got = together([server(f"select public.claim_stripe_event('evt_race_{r}', 'payment_intent.succeeded') ->> 'outcome'")] * 8)
        n = [g for g, _ in got].count("claimed")
        return refused(got) or (None if n == 1 else f"{n} workers got it: {got}")

    @race("refund", "Two people refund the same order at once: together, never more than was paid")
    def _(r):
        n, = many(1)
        do(f"select public.paid({n}, 'ref', 'confirmed', 2754)")
        got = together([user(k, f"select public.refund_same_day_amount(public.x('ref', {n}), 2000, 'missing', 'two at once', gen_random_uuid())") for k in (3, 7, 3)] + [user(3, f"select public.refund_same_day_amount(public.x('ref', {n}), 100, 'late', 'the same one twice', public.x('rid', {n}))")] * 3)
        total = do(f"select sum(cents) || ' ' || count(*) from private.shop_refunds where order_id = public.x('ref', {n})")
        if refused(got, "more than is left") or total != "2100 2": return refused(got, "more than is left") or f"cents and refunds: {total}"
        # The bank turned the first one down. Someone else sent it another way, and then the first is tried again.
        do(f"update private.shop_refunds set status = 'failed' where order_id = public.x('ref', {n}) and cents = 2000")
        got = together([user(3, f"select public.refund_same_day_amount(public.x('ref', {n}), 2600, 'missing', 'another way', gen_random_uuid())"), user(7, f"select public.retry_shop_refund(public.failed_refund({n}))")], 10)
        out = do(f"select sum(cents) from private.shop_refunds where order_id = public.x('ref', {n}) and status <> 'failed'")
        return refused(got, "more than is left") or (None if int(out) <= 2754 else f"${int(out) / 100:.2f} going back on a $27.54 order")

    @race("question", "The same question about an order, sent four times over bad signal, is one question and no error")
    def _(r):
        n, = many(1)
        do(f"select public.paid({n}, 'que')")
        got = together([user(n, f"select public.ask_order_help(public.x('que', {n}), 'concierge', 'Can you leave it inside?', public.x('qid', {n}))")] * 4)
        made = do(f"select count(*) from public.claims where shop_order_id = public.x('que', {n})")
        return refused(got) or (None if made == "1" and len({g for g, _ in got}) == 1 else f"{made} questions, answers {got}")

    @race("weekly", "The weekly booking runs twice at once: one pickup, and nobody hears that it failed")
    def _(r):
        n, = many(1)
        do(f"select public.weekly({n})")
        at = do(f"select ((select min(day) from private.autopilot_slots(public.p({n}))) - 2 + time '9:05') at time zone 'America/Los_Angeles'")
        got = together([server(f"select public.autopilot_tick('{at}')")] * 3)
        now = do(f"select (select count(*) from public.orders where user_id = public.p({n})) || ' ' || (select string_agg(state, ',') from public.autopilot_days where user_id = public.p({n})) || ' ' || (select count(*) from public.notifications where user_id = public.p({n}) and title like 'We couldn%')")
        return refused(got) or (None if now == "1 booked 0" else f"orders, days, and bad news: {now}")

    @race("route", "Two drivers accept the same three stops, and one of them taps twice: one driver has all of them")
    def _(r):
        them = many(3)
        do("".join(f"select public.sched({n}, null);" for n in them))
        ids = do(f"select array_agg(s.id order by s.id)::text from public.stops s join public.orders o on o.id = s.order_id where o.user_id in ({', '.join(f'public.p({n})' for n in them)}) and s.kind = 'laundry_pickup'")
        do(f"insert into public.driver_shifts (driver_id) select public.p(d) from generate_series(4, 5) d where not exists (select 1 from public.driver_shifts s where s.driver_id = public.p(d) and s.ended_at is null); update public.app_settings set value = value || '{{\"enabled\": true, \"offers\": true}}' where key = 'drive_routing'; delete from public.route_offers;")
        for d in (4, 5): do(as_admin(f"select public.offer_stops(public.p({d}), '{ids}')"))
        offer = "select public.answer_route_offer(public.offer_of(), true) ->> 'ok'"
        got = together([user(4, offer), user(5, offer), user(5, offer), user(4, offer)])
        now = do(f"select count(distinct assigned_driver_id) || ' ' || count(assigned_driver_id) || ' ' || (select count(*) from public.route_offers where state = 'accepted') from public.stops where id = any ('{ids}')")
        yes = {4 if i in (0, 3) else 5 for i, (g, _) in enumerate(got) if g == "true"}
        return refused(got) or (None if now == "1 3 1" and len(yes) == 1 else f"drivers, stops, accepted: {now}. Told yes: {yes}")

    @race("tip", "The app and two links tip one driver at the same moment: one tip gets through, and nobody else is charged")
    def _(r):
        n, = many(1)
        do(f"select public.home({n})")
        app = server(f"select public.reserve_order_tip(public.x('home', {n}), public.p({n}), 400) ->> 'ok'")
        got = together([server(f"select public.link_tip({n}, {i % 2 + 1}, public.x('tap{i}', {n}))") for i in range(4)] + [server(f"select public.link_tip({n}, 1, public.x('tap0', {n}))"), app, app], 8)
        live = int(do(f"select count(*) from private.tracking_tips where order_id = public.x('home', {n}) and status in ('new', 'action', 'processing', 'paid')"))
        made, mine = [g for g, _ in got[:5]].count("create"), any(g == "true" for g, _ in got[5:])
        return refused(got) or (None if live == made and live + mine == 1 else f"links {live}, app {mine}, answers {[g for g, _ in got]}")

    @race("tip-paid", "Stripe and the page say it's paid at once, over and over, as the account is deleted: the driver is paid once")
    def _(r):
        n, = many(1)
        do(f"select public.home({n})"); do(server(f"select public.link_tip({n}, 1, public.x('tap', {n}))")[0] + f"select public.link_tip({n}, 1, public.x('tap', {n}))")
        said = lambda s: server(f"select public.settle_tracking_tip(public.tip_of(public.x('tap', {n})), 'pi_tip{n}', '{s}', 400) ->> 'code'")
        got = together([said("succeeded")] * 5 + [said("requires_action"), said("processing"), server(f"select public.anonymize_deleted_account(public.p({n}))")], 15)
        now = do(f"select t.status || ' ' || (select count(*) || ' ' || sum(amount_cents) from private.driver_ledger where source = 'linktip:' || t.id) from private.tracking_tips t where t.attempt = public.x('tap', {n})")
        return refused(got) or (None if now == "paid 1 400" else f"tip and pay: {now}")

    @race("tip-two", "A card we'd given up on goes through with the next one: one is kept, and the other goes back")
    def _(r):
        n, = many(1)
        do(f"select public.home({n})")
        one, two = (f"public.x('tap{i}', {n})" for i in (1, 2))
        first = server("")[0]
        do(first + f"select public.link_tip({n}, 1, {one}); select public.settle_tracking_tip(public.tip_of({one}), 'pi_a{n}', 'canceled'); select public.link_tip({n}, 2, {two})")
        got = together([server(f"select public.settle_tracking_tip(public.tip_of({t}), 'pi_{k}{n}', 'succeeded', 400) ->> 'code'") for t, k in ((one, "a"), (two, "b"))] * 3, 5)
        now = do(f"select string_agg(status, ' ' order by status) || ' ' || (select count(*) from private.driver_ledger l join private.tracking_tips x on l.source = 'linktip:' || x.id where x.order_id = public.x('home', {n})) from private.tracking_tips where order_id = public.x('home', {n})")
        return refused(got) or (None if now == "duplicate paid 1" and {g for g, _ in got} == {"paid", "refund"} else f"{now}, answers {[g for g, _ in got]}")

    print(f"\n{len(passed)} races passed, {len(failed)} failed" + (f": {', '.join(failed)}" if failed else ""))
    sys.exit(1 if failed else 0)


def as_admin(call):
    first, text = user(3, call)
    return first + text


if __name__ == "__main__":
    main()
