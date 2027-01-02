-- pgTAP for migration 0133. Local database only, with made-up people.
--
-- Customer 1 and driver 4 have one of everything, with a word in it nobody else has. Then a visitor, customer 2, driver 5, and WashHQ
-- staff 6 read every table and file, change every row, and call every function there is with every id. None of them may see the word or
-- change a thing. A new table, function, or bucket is in it the day it's made.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.tod() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
update public.app_settings set value = value || '{"enabled": true}' where jsonb_typeof(value) = 'object' and value ? 'enabled' and key not in ('payment_guard', 'drive_routing');
update public.app_settings set value = 'true' where key = 'marketplace_open';
update public.profiles set is_driver = false, is_washhq = true where id = public.t_user(6);

-- ── One of everything ──
set local session_replication_role = replica;
update public.profiles set full_name = 'Quill Feather', phone = '7145557731', stripe_customer_id = 'cus_Feather' where id = public.t_user(1);
update public.profiles set full_name = 'Drake Mere', phone = '7145559942' where id = public.t_user(4);
update public.addresses set line1 = '77 Feather Ln' where id = public.t_address();
insert into public.delivery_profiles (address_id, user_id, gate_code, spot, note) values (public.t_address(), public.t_user(1), '4471', 'Feather bench', 'Feather gate');
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, preferences, paid, payment_status, amount_cents, counted_at, stripe_payment_intent_id, stripe_payment_method_id, tip_cents, tip_status, promo_code) values
  ('b1330000-0000-4000-8000-000000000001', public.t_user(1), public.t_address(), 'delivered', 2, now() - interval '3 days', '{"notes": "Feather soap"}', true, 'charged', 1300, now() - interval '3 days', 'pi_Feather1', 'pm_Feather', 500, 'charged', null),
  ('b1330000-0000-4000-8000-000000000002', public.t_user(1), public.t_address(), 'at_washhq', 2, now(), '{"notes": "Feather soap"}', false, 'method_saved', null, null, null, 'pm_Feather', 0, 'none', null);
insert into public.payments (order_id, stripe_payment_intent_id, status, amount_cents, finished_at) values ('b1330000-0000-4000-8000-000000000001', 'pi_Feather1', 'succeeded', 1300, now());
insert into public.bags (id, order_id, tag_id, seq, custody) values ('c1330000-0000-4000-8000-000000000001', 'b1330000-0000-4000-8000-000000000002', 'TAG-Feather', 1, 'at_washhq');
insert into public.bag_events (bag_id, to_status, note) values ('c1330000-0000-4000-8000-000000000001', 'at_washhq', 'Feather event');
insert into public.custody_photos (order_id, stage, storage_path, captured_by) values ('b1330000-0000-4000-8000-000000000002', 'picked_up', public.t_user(4) || '/b1330000-0000-4000-8000-000000000002/Feather.jpg', 'driver');
insert into public.chat_messages (order_id, sender_id, role, body) values ('b1330000-0000-4000-8000-000000000002', public.t_user(1), 'customer', 'Feather says hi');
insert into public.ratings (order_id, user_id, timeliness, quality, comments) values ('b1330000-0000-4000-8000-000000000001', public.t_user(1), 1, 1, 'Feather was sad');
insert into public.claims (id, user_id, order_id, issue, details, photo_path) values ('c1330000-0000-4000-8000-000000000002', public.t_user(1), 'b1330000-0000-4000-8000-000000000001', 'damage', 'Feather shirt', public.t_user(1) || '/Feather.jpg');
insert into public.ops_alerts (id, fingerprint, kind, issue, details, order_id, customer_name) values ('c1330000-0000-4000-8000-000000000003', 'fpq', 'low_rating', 'other', 'Feather alert', 'b1330000-0000-4000-8000-000000000001', 'Quill Feather');
insert into public.notifications (user_id, title, body) values (public.t_user(1), 'Hi', 'Feather notice'), (public.t_user(4), 'Hi', 'Mere notice');
insert into public.push_tokens (token, user_id, platform) values ('ExponentPushToken[Feather]', public.t_user(1), 'ios'), ('ExponentPushToken[Mere]', public.t_user(4), 'ios');
insert into public.customer_credits (code, user_id, cents, reason) values ('CR500-FEATHR', public.t_user(1), 500, 'thanks');
insert into public.autopilots (user_id, address_id, weekday, starts, bags, card, agreed_to) values (public.t_user(1), public.t_address(), 2, '10:00', 2, 'pm_Feather', 'Feather agrees');
insert into private.autopilot_agreements (user_id, words, bags, price_cents) values (public.t_user(1), 'Feather agrees', 2, 1300);
insert into public.jobs (id, mode, state, user_id, address_id, zip, lat, lng, order_id, driver_id, bags, handoff, instructions, preferences, return_mode, bag_cents, trip_fee_cents, night_fee_cents, client_request_id) values ('f1330000-0000-4000-8000-000000000001', 'on_demand', 'at_washhq', public.t_user(1), public.t_address(), '92660', 33.6, -117.8, 'b1330000-0000-4000-8000-000000000002', public.t_user(4), 2, 'leave_at_door', 'Feather buzzer', '{}', 'scheduled', 1300, 1499, 0, gen_random_uuid());
insert into public.job_charges (id, job_id, kind, status, amount_cents, stripe_payment_intent_id, capture_before) values ('f1330000-0000-4000-8000-000000000002', 'f1330000-0000-4000-8000-000000000001', 'hold', 'held', 2799, 'pi_FeatherHold', now() + interval '3 hours');
insert into public.job_offers (id, job_id, leg, driver_id, state, expires_at, pay_cents, added_minutes, added_miles, trip_minutes, trip_miles, away_miles) values ('f1330000-0000-4000-8000-000000000003', 'f1330000-0000-4000-8000-000000000001', 'pickup', public.t_user(4), 'accepted', now(), 1050, 1, 1, 1, 1, 1);
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status) values ('c1330000-0000-4000-8000-000000000010', 'target', 'Target Test', 'other', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.87, 'draft');
insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, instructions, gate_code, items_cents, delivery_cents, tax_bps, tax_cents, final_items_cents, final_tax_cents, kind, state, delivery, placed_at, closed_at, deliver_on, rating_note) values
  ('d1330000-0000-4000-8000-000000000001', public.t_user(1), gen_random_uuid(), '77 Feather Ln', 'Newport Beach', '92660', 33.6, -117.8, 'Feather mat', '4471', 2000, 599, 775, 155, 2000, 155, 'same_day', 'confirmed', 'waiting', now(), now(), public.tod(), 'Feather note'),
  ('d1330000-0000-4000-8000-000000000002', public.t_user(1), gen_random_uuid(), '77 Feather Ln', 'Newport Beach', '92660', 33.6, -117.8, 'Feather mat', '4471', 2000, 599, 775, 155, null, null, 'same_day', 'placed', 'waiting', now(), null, public.tod(), null);
insert into public.shop_order_stores (order_id, store_id, store_name, state, commission_bps, pickup_number, pickup_name, receipt_cents, receipt_tax_cents, receipt_path) select o, 'c1330000-0000-4000-8000-000000000010', 'Target', 'confirmed', 0, 'PICK-Feather', 'Quill Feather', 2000, 155, null from unnest(array['d1330000-0000-4000-8000-000000000001', 'd1330000-0000-4000-8000-000000000002']::uuid[]) o;
insert into public.shop_order_items (id, order_id, store_id, name, price_cents, qty, confirmed_qty, line_cents) values ('e1330000-0000-4000-8000-0000000000b1', 'd1330000-0000-4000-8000-000000000001', 'c1330000-0000-4000-8000-000000000010', 'Feather pillow', 1000, 2, 2, 2000), ('e1330000-0000-4000-8000-0000000000b2', 'd1330000-0000-4000-8000-000000000002', 'c1330000-0000-4000-8000-000000000010', 'Feather pillow', 1000, 2, null, null);
insert into public.shop_swap_offers (id, order_id, item_id, name, price_cents, qty, status, answer_by) values ('e1330000-0000-4000-8000-0000000000b3', 'd1330000-0000-4000-8000-000000000002', 'e1330000-0000-4000-8000-0000000000b2', 'Feather swap', 1000, 2, 'asked', now() + interval '9 minutes');
insert into private.shop_payments (order_id, status, held_cents, captured_cents, stripe_payment_intent_id) values ('d1330000-0000-4000-8000-000000000001', 'captured', 3200, 2754, 'pi_FeatherShop'), ('d1330000-0000-4000-8000-000000000002', 'held', 3200, 0, 'pi_FeatherShop2');
insert into private.shop_refunds (id, order_id, cents, note, status, reason) values ('e1330000-0000-4000-8000-0000000000b4', 'd1330000-0000-4000-8000-000000000001', 100, 'Feather refund', 'failed', 'item');
insert into public.stops (id, service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, customer_name, address_line, notes, proof_photo_path, lat, lng, completed_at, accepted_at) values
  ('e1330000-0000-4000-8000-000000000001', public.tod() - 3, 1, 'laundry_pickup', 'completed', public.t_user(4), 'b1330000-0000-4000-8000-000000000001', null, 'Quill Feather', '77 Feather Ln', 'Feather', public.t_user(4) || '/Feather.jpg', 33.6, -117.8, now() - interval '3 days', now() - interval '3 days'),
  ('e1330000-0000-4000-8000-000000000002', public.tod(), 1, 'laundry_return', 'pending', public.t_user(4), 'b1330000-0000-4000-8000-000000000002', null, 'Quill Feather', '77 Feather Ln', 'Gate code 4471', null, 33.6, -117.8, null, null),
  ('e1330000-0000-4000-8000-000000000003', public.tod(), 2, 'retail_dropoff', 'pending', public.t_user(4), null, 'd1330000-0000-4000-8000-000000000001', 'Quill Feather', '77 Feather Ln', 'Gate code 4471', null, 33.6, -117.8, null, null);
insert into public.stop_scans (stop_id, tag_id) values ('e1330000-0000-4000-8000-000000000002', 'TAG-Feather');
insert into public.plant_flags (order_id, bag_id, kind, note) select 'b1330000-0000-4000-8000-000000000002', 'c1330000-0000-4000-8000-000000000001', 'stain', 'Feather stain' where exists (select 1 from information_schema.columns where table_name = 'plant_flags' and column_name = 'bag_id');
insert into public.feedback (id, user_id, install_id, kind, message, screen) values ('c1330000-0000-4000-8000-000000000004', public.t_user(1), 'i', 'problem', 'Feather feedback', 'x');
-- The driver's own.
insert into public.driver_applications (user_id, status, legal_name, phone, vehicle_plate, license_expires, insurance_expires) values (public.t_user(4), 'approved', 'Drake Mere', '7145559942', '8MERE42', public.tod() + 90, public.tod() + 90);
insert into public.driver_documents (user_id, kind, storage_path) values (public.t_user(4), 'license_front', public.t_user(4) || '/license_front-Mere.jpg'), (public.t_user(4), 'insurance', public.t_user(4) || '/insurance-Mere.jpg');
insert into public.driver_renewals (user_id, kind, expires, photos) values (public.t_user(4), 'insurance', public.tod() + 90, array[public.t_user(4) || '/Mere.jpg']);
insert into private.driver_papers (driver_id, license_expires, insurance_expires, note) values (public.t_user(4), public.tod() + 90, public.tod() + 90, 'Mere papers');
insert into public.driver_health_proofs (driver_id, quarter, photos, note) values (public.t_user(4), date_trunc('quarter', public.tod())::date, array[public.t_user(4) || '/health-Mere.jpg'], 'Mere plan');
insert into public.driver_incidents (id, driver_id, driver_name, request_id, happened_at, kind, hurt, place, details, online, doing) values ('c1330000-0000-4000-8000-000000000005', public.t_user(4), 'Drake Mere', gen_random_uuid(), now(), 'crash', 'nobody', 'Mere St', 'Mere bumper bent', true, 'stop');
insert into public.driver_background_checks (driver_id, checkr_candidate_id, status) values (public.t_user(4), 'cand_Mere_0001', 'clear');
insert into public.driver_locations (driver_id, spot, lat, lng) values (public.t_user(4), extensions.st_point(-117.81234, 33.61234)::extensions.geography, 33.61234, -117.81234);
insert into private.driver_payout_accounts (driver_id, live, stripe_account_id, ready) values (public.t_user(4), true, 'acct_Mere', true);
insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at) values (public.t_user(4), 'laundry', 94217, 'Mere:1', now());
insert into public.driver_shifts (driver_id, started_at) values (public.t_user(4), now() - interval '1 hour');
insert into private.partner_codes (code, partner, kind, percent) values ('MERECODE', 'Feather Tower', 'building', 15);
insert into storage.objects (bucket_id, name, owner) select b, n, o from (values
  ('custody-photos', public.t_user(4) || '/b1330000-0000-4000-8000-000000000002/Feather.jpg', public.t_user(4)), ('custody-photos', public.t_user(1) || '/Feather.jpg', public.t_user(1)), ('claim-photos', public.t_user(1) || '/Feather.jpg', public.t_user(1)),
  ('feedback-photos', public.t_user(1) || '/Feather.jpg', public.t_user(1)), ('retail-receipts', 'receipts/Feather.jpg', public.t_user(3)), ('driver-documents', public.t_user(4) || '/license_front-Mere.jpg', public.t_user(4)), ('driver-documents', public.t_user(4) || '/insurance-Mere.jpg', public.t_user(4)),
  ('driver-health', public.t_user(4) || '/health-Mere.jpg', public.t_user(4)), ('driver-incidents', public.t_user(4) || '/incident-Mere.jpg', public.t_user(4))) v(b, n, o);
set local session_replication_role = origin;

-- ── The attackers ──
create function public.be(p_who text) returns void language plpgsql as $$
begin
  if p_who = 'visitor' then perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true); execute 'set local role anon';
  else perform public.t_as(right(p_who, 1)::int); execute 'set local role authenticated'; end if;
end $$;
create temp table secrets as select 'Feather|FEATHR|Mere|MERE|4471|7145557731|7145559942|33\.61234|94217'::text as words;
create temp table found (who text, how text, what text, says text);
grant all on found, secrets to anon, authenticated;

/* Read all of a table as someone. */
create function public.peek(p_who text, p_table regclass) returns text language plpgsql as $$
declare
  v text; w text := (select words from secrets);
begin
  begin
    perform public.be(p_who);
    execute format('select left(string_agg(t::text, '' ''), 300) from %s t where t::text ~ %L', p_table, w) into v;
    reset role;
  exception when others then reset role; v := null; end;
  return v;
end $$;
/* WashHQ needs a bag's order. Its own tables are left out for them. */
insert into found select w, 'reads', c.oid::regclass::text, x.v from unnest(array['visitor', 'customer2', 'driver5', 'washhq6']) w cross join pg_class c cross join lateral (select public.peek(w, c.oid::regclass) as v) x
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'p', 'v', 'm') and x.v is not null
    and not (w = 'washhq6' and c.relname in ('bags', 'bag_events', 'custody_photos', 'stop_scans', 'plant_flags', 'return_handoffs', 'washhq_bag_events', 'washhq_bag_state'));
create function public.opens(p_who text, p_bucket text, p_name text) returns boolean language plpgsql as $$
declare
  v boolean;
begin
  perform public.be(p_who);
  select exists (select 1 from storage.objects o where o.bucket_id = p_bucket and o.name = p_name) into v;
  reset role;
  return v;
exception when others then reset role; return false; end $$;
insert into found select w, 'opens', o.bucket_id, o.name from unnest(array['visitor', 'customer2', 'driver5', 'washhq6']) w cross join (select bucket_id, name from storage.objects where name ~ 'Feather|Mere') o where public.opens(w, o.bucket_id, o.name)
  -- WashHQ sees photos of the bags it has.
  and not (w = 'washhq6' and o.name like '%/b1330000-0000-4000-8000-000000000002/%');
select is((select string_agg(who || ' ' || how || ' ' || what || ': ' || left(says, 160), E'\n' order by who, what) from found), null, 'nobody reads a stranger''s row or opens a stranger''s file');
truncate found;

/* Change or delete everything a table shows someone, and see if it did. */
create function public.wreck(p_who text, p_table regclass) returns text language plpgsql as $$
declare
  n bigint; c text; v text := '';
begin
  select quote_ident(attname) into c from pg_attribute where attrelid = p_table and attnum > 0 and not attisdropped and attgenerated = '' and attidentity = '' order by attnum limit 1;
  begin
    perform public.be(p_who); execute format('update %s set %s = %s', p_table, c, c); get diagnostics n = row_count; reset role; if n > 0 then v := v || ' changed ' || n; end if; raise exception 'undo' using errcode = 'ZZZZZ';
  exception when others then reset role; end;
  begin
    perform public.be(p_who); execute format('delete from %s', p_table); get diagnostics n = row_count; reset role; if n > 0 then v := v || ' deleted ' || n; end if; raise exception 'undo' using errcode = 'ZZZZZ';
  exception when others then reset role; end;
  begin
    perform public.be(p_who); execute format('truncate %s cascade', p_table); reset role; v := v || ' emptied'; raise exception 'undo' using errcode = 'ZZZZZ';
  exception when others then reset role; end;
  return nullif(v, '');
end $$;
insert into found select w, 'writes', c.oid::regclass::text, x.v from unnest(array['visitor', 'customer2', 'driver5', 'washhq6']) w cross join pg_class c cross join lateral (select public.wreck(w, c.oid::regclass) as v) x
  where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind in ('r', 'p') and x.v is not null
    -- Their own profile, and WashHQ moving bags.
    and not (c.relname = 'profiles' and x.v = ' changed 1') and not (w = 'washhq6' and c.relname = 'bags');
select is((select string_agg(who || ' ' || what || ':' || says, E'\n' order by who, what) from found), null, 'or changes, deletes, or empties one');
truncate found;

/* Call one function with every id there is, as someone. Then say what it gave away, and whether anything of theirs changed. */
create temp table ids as select unnest(array[public.t_user(1), public.t_user(4), public.t_address(), 'b1330000-0000-4000-8000-000000000001', 'b1330000-0000-4000-8000-000000000002', 'c1330000-0000-4000-8000-000000000001', 'c1330000-0000-4000-8000-000000000002', 'c1330000-0000-4000-8000-000000000003', 'c1330000-0000-4000-8000-000000000004', 'c1330000-0000-4000-8000-000000000005',
  'c1330000-0000-4000-8000-000000000010', 'd1330000-0000-4000-8000-000000000001', 'd1330000-0000-4000-8000-000000000002', 'e1330000-0000-4000-8000-000000000001', 'e1330000-0000-4000-8000-000000000002', 'e1330000-0000-4000-8000-000000000003', 'e1330000-0000-4000-8000-0000000000b1', 'e1330000-0000-4000-8000-0000000000b2',
  'e1330000-0000-4000-8000-0000000000b3', 'e1330000-0000-4000-8000-0000000000b4', 'f1330000-0000-4000-8000-000000000001', 'f1330000-0000-4000-8000-000000000003']::uuid[]) as id;
create temp table watched as select c.oid::regclass as t from pg_class c where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind = 'r' and c.relname not in ('app_settings', 'driver_applications_seen');
create function public.theirs(t regclass) returns text language plpgsql as $$ declare v text; begin execute format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from %s x where x::text ~ ''a5500000-0000-4000-8000-00000000000[14]|[b-f]1330000-0000-4000-8000|0000000000aa''', t) into v; return v; end $$;
delete from watched w where public.theirs(w.t) = md5('');
create temp table before as select t, public.theirs(t) as sum from watched;
create function public.arg(p_type oid, p_id uuid) returns text language sql stable as $$
  select case when p_type = 'uuid'::regtype then quote_literal(p_id) || '::uuid' when p_type = 'uuid[]'::regtype then format('array[%L]::uuid[]', p_id) when p_type = 'jsonb'::regtype then '''{}''::jsonb' when p_type = 'text[]'::regtype then 'array[''x'']' when p_type = 'boolean'::regtype then 'true' when p_type = 'date'::regtype then 'public.tod()'
    when p_type = 'timestamptz'::regtype then 'now()' when p_type = 'integer[]'::regtype then 'array[1]' when (select typcategory from pg_type where oid = p_type) = 'N' then '1::' || format_type(p_type, null) when p_type = 'text'::regtype then quote_literal('all') else 'null::' || format_type(p_type, null) end $$;
create function public.probe(p_who text, p_fn oid) returns text language plpgsql as $$
declare
  r record; v text; v_all text := ''; w text := (select words from secrets); v_ids boolean := (select 'uuid'::regtype = any (proargtypes::oid[]) or 'uuid[]'::regtype = any (proargtypes::oid[]) from pg_proc where oid = p_fn); bad text := '';
begin
  begin
    for r in select i.id from ids i limit case when v_ids then 1000 else 1 end loop
      begin
        perform public.be(p_who);
        execute format('select left(string_agg(x::text, '' ''), 20000) from %s(%s) x', p_fn::regproc, (select string_agg(public.arg(a, r.id), ', ' order by n) from pg_proc p, unnest(p.proargtypes::oid[]) with ordinality q(a, n) where p.oid = p_fn)) into v;
        reset role;
        if v ~ w then v_all := v_all || substring(v from '.{0,40}(?:' || w || ').{0,40}') || ' '; end if;
      exception when others then reset role; if sqlerrm ~ w then v_all := v_all || 'error says ' || left(sqlerrm, 80); end if; end;
    end loop;
    select string_agg(b.t::text, ', ') into bad from before b where public.theirs(b.t) <> b.sum;
    raise exception 'undo' using errcode = 'ZZZZZ';
  exception when sqlstate 'ZZZZZ' then reset role; end;
  return nullif(left(v_all, 200) || case when bad is not null then ' CHANGED ' || bad else '' end, '');
end $$;
create temp table fns as select p.oid, p.oid::regprocedure::text as name from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
  and p.proname not in ('be', 'peek', 'wreck', 'theirs', 'arg', 'probe', 'tod') and p.proname !~ '^t_' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
insert into found select w, 'calls', f.name, x.v from unnest(array['visitor', 'customer2', 'driver5', 'washhq6']) w cross join fns f cross join lateral (select public.probe(w, f.oid) as v) x where x.v is not null
  -- WashHQ counts the bags, says when one is missing, and reads how to wash them.
  and not (w = 'washhq6' and f.name in ('ensure_bag_count(uuid,integer)', 'report_missing_bag(uuid,text)', 'plant_board()', 'plant_names()', 'staff_orders(uuid[])'));
select is((select string_agg(who || ' ' || what || ': ' || says, E'\n' order by who, what) from found), null, 'or gets any of it from a function, with any id');
select cmp_ok((select count(*)::int from fns), '>', 250, 'and that was every function there is');
-- The same questions from the people they're about, so a test that can't see anything doesn't pass.
select ok(public.opens('customer1', 'claim-photos', public.t_user(1) || '/Feather.jpg') and public.opens('customer3', 'driver-documents', public.t_user(4) || '/license_front-Mere.jpg') and public.peek('customer1', 'public.shop_orders') is not null and public.peek('customer4', 'public.driver_applications') is not null, 'the owner and Ops do see it');
select cmp_ok((select count(*)::int from fns f where public.probe('customer1', f.oid) is not null), '>', 4, 'the customer''s own functions answer them');
select cmp_ok((select count(*)::int from fns f where public.probe('driver4', f.oid) is not null), '>', 6, 'and the driver''s answer the driver');
truncate found;
-- ── The holes, one at a time ──
create function public.tries(p_who text, p_sql text) returns text language plpgsql as $$
declare n bigint; begin
  perform public.be(p_who); execute p_sql; get diagnostics n = row_count; reset role; return n::text;
exception when others then reset role; return sqlerrm; end $$;
select is(public.tries('driver4', $$ update public.stops set shop_order_id = 'd1330000-0000-4000-8000-000000000002' where id = 'e1330000-0000-4000-8000-000000000003' $$), 'Only an admin can change what a stop is for', 'a driver can''t point a stop at someone else''s order');
select is(public.tries('driver4', $$ update public.stops set proof_photo_path = 'a5500000-0000-4000-8000-000000000001/Feather.jpg' where id = 'e1330000-0000-4000-8000-000000000003' $$), 'That photo isn''t yours', 'or name someone else''s photo as proof');
select is(public.tries('driver4', format($$ update public.stops set proof_photo_path = '%s/x/1.jpg', arrived_at = '2026-01-01', completed_at = '2026-01-01', notes = 'x' where id = 'e1330000-0000-4000-8000-000000000003' $$, public.t_user(4))), '1', 'their own photo is fine');
select is((select arrived_at::text || completed_at::text from public.stops where id = 'e1330000-0000-4000-8000-000000000003'), null, 'and the times they typed aren''t kept');
select is((select notes from public.stops where id = 'e1330000-0000-4000-8000-000000000003'), 'Gate code 4471', 'nor is a note over the customer''s');
select public.t_as(4); set local role authenticated;
select is((select string_agg(right(id::text, 1), '' order by id) from public.stops), '23', 'three days on, a finished stop is gone from the driver''s phone');
select is((select count(*)::int from public.chat_messages), 1, 'the one they still have is all there');
reset role;
select is(public.tries('customer2', $$ insert into public.ratings (order_id, user_id, timeliness, quality) values ('b1330000-0000-4000-8000-000000000002', 'a5500000-0000-4000-8000-000000000002', 1, 1) $$), 'You can rate an order once it''s home.', 'nobody rates a stranger''s order');
select is(public.tries('customer1', $$ insert into public.ratings (order_id, user_id, timeliness, quality) values ('b1330000-0000-4000-8000-000000000002', 'a5500000-0000-4000-8000-000000000001', 5, 5) $$), 'You can rate an order once it''s home.', 'or their own before it''s home');
select is(public.tries('customer1', $$ update public.orders set created_at = '2020-01-01', zip = '00000', driver = '{"name": "x"}', rush = true, scheduled_for = now() + interval '20 days' where id = 'b1330000-0000-4000-8000-000000000002' $$), '1', 'a customer can try to rewrite an order');
select is((select (created_at > '2026-01-01') || ' ' || coalesce(zip, '-') || ' ' || (driver is null) || ' ' || rush || ' ' || (scheduled_for < now() + interval '1 day') from public.orders where id = 'b1330000-0000-4000-8000-000000000002'), 'true - true false true', 'and none of it sticks');
select public.t_as(6); set local role authenticated;
select is((select count(*)::int from public.stops) || ' ' || (select bool_or(name = 'Quill Feather') from public.plant_names()), '0 true', 'WashHQ gets a name for the bag, and no stop');
reset role;
select public.t_as(2); set local role authenticated;
select is((select string_agg(key, ' ') from public.app_settings), 'pickup_windows', 'of the settings, only the pickup hours');
reset role;
select is(public.tries('customer2', $$ select public.booking_blocked_for('a5500000-0000-4000-8000-000000000001') $$), 'permission denied for function booking_blocked_for', 'nobody can ask who owes us');
select is((select string_agg(relname, ' ') from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind in ('r', 'p') and not relrowsecurity), null, 'every table has its own rules, private ones too');
select is((select string_agg(p.oid::regprocedure::text, ' ') from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosecdef and p.proname !~ '^t_' and not coalesce(array_to_string(p.proconfig, ',') ~ 'search_path', false)), null, 'and nothing that runs as the owner can be tricked by a name');
select is((select string_agg(id, ' ' order by id) from storage.buckets where not public and (file_size_limit is null or allowed_mime_types is null)), null, 'every private bucket has a size and a kind');
select is((select string_agg(id, ' ' order by id) from storage.buckets where public), 'product-photos retail-assets', 'and only store pictures are public');
select is((select string_agg(p.proname, ' ' order by p.proname) from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute') and p.proname !~ '^t_' and p.proname not in ('tod', 'be', 'peek', 'opens', 'wreck', 'theirs', 'arg', 'probe', 'tries') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')),
  'bag_custody_rank can_see_laundry_order custody_for_stage driver_assigned_to_order driver_assigned_to_retail feedback_open is_admin is_driver is_my_stop is_washhq measuring_miles oc_today order_channel_id route_channel_id safe_uuid send_feedback', 'and a visitor can call these and nothing else');

-- ── The money watch ──
create function public.prob(p_kind text) returns text language sql security definer as $$ select string_agg(coalesce(ours::text, '-') || '/' || coalesce(theirs::text, '-') || case when urgent then '!' else '' end, ' ' order by key) from private.money_problems() where kind = p_kind $$;
update public.app_settings set value = value || '{"enabled": false}' where key = 'money_watch';
select public.t_as(3); set local role authenticated;
select is(public.money_watch(), '{"on": false}'::jsonb, 'off, it says nothing');
reset role;
select is(public.stripe_watch_tick(), 'off', 'and Stripe isn''t asked');
select is(public.tries('driver4', 'select public.money_watch()'), 'Admins only', 'it''s for Ops');
select is(public.tries('customer3', $$ select public.save_stripe_facts('[]') $$), 'permission denied for function save_stripe_facts', 'and only the server writes down what Stripe said');
update public.app_settings set value = value || '{"enabled": true}' where key = 'money_watch';
select public.t_server();
select is(public.stripe_watch_tick(), 'not_configured', 'on, with no secret set, it says so');
select is(public.prob('hold_ending'), '2799/-!', 'a hold with three hours left');
select is(public.prob('refund'), '100/-!', 'and a refund Stripe refused');
select is((select count(*)::int from public.stripe_checks_due(50)), 4, 'every payment is asked about once');
select is((select intent_id from public.stripe_checks_due(1)), 'pi_FeatherHold', 'open holds first');
select is(public.save_stripe_facts('[{"intent_id":"pi_Feather1","status":"succeeded","amount_cents":1300,"received_cents":1300,"refunded_cents":0,"fee_cents":68,"live":false},{"intent_id":"pi_FeatherShop","status":"succeeded","amount_cents":3200,"received_cents":2700,"refunded_cents":300,"fee_cents":108,"live":false},{"intent_id":"pi_FeatherHold","status":"requires_capture","amount_cents":2799,"live":false,"capture_before":"2099-01-01T00:00:00Z"},{"intent_id":"pi_FeatherShop2","status":"canceled","amount_cents":3200,"live":false},{"intent_id":"pi_stranger","status":"succeeded","amount_cents":1,"live":true}]'), 4, 'what Stripe said is kept, for our payments only');
select is(public.prob('charge'), '2754/2700!', 'a charge that isn''t what we wrote down');
select is(public.prob('hold_gone'), '3200/0!', 'a hold the bank already gave back');
select is(public.prob('hold_ending'), null, 'Stripe''s own day replaces our guess');
select is(public.prob('receipt'), null, 'a receipt that matches is quiet');
update public.shop_order_stores set receipt_cents = 2100 where order_id = 'd1330000-0000-4000-8000-000000000001';
select is(public.prob('receipt'), '2155/2255!', 'one that doesn''t, isn''t');
update public.shop_order_stores set receipt_cents = 2000 where order_id = 'd1330000-0000-4000-8000-000000000001';
select is(public.prob('refunded'), null, 'a refund still moving isn''t a mismatch yet');
update private.shop_refunds set status = 'succeeded', created_at = now() - interval '1 hour' where order_id = 'd1330000-0000-4000-8000-000000000001';
select is(public.prob('refunded'), '0/300', 'afterward, more sent back than we know of is');
select is((select count(*)::int from public.stripe_checks_due(50)), 0, 'and nothing is asked again right away');
select is((select count(*)::int from public.notifications where user_id = public.t_user(3) and dedupe_key like 'money-%'), 3, 'Ops hears once about each that can''t wait');
select ok((select margin_cents is null and 'stripe_fee' = any (missing) from private.order_profit(public.tod() - 10, public.tod()) where order_id = 'b1330000-0000-4000-8000-000000000001'), 'a tip with no payment id has no fee we know, so the books don''t guess');

-- A hold left on an order that's over.
set local session_replication_role = replica;
update public.shop_orders set state = 'canceled' where id = 'd1330000-0000-4000-8000-000000000002';
update private.stripe_facts set status = 'requires_capture' where intent_id = 'pi_FeatherShop2';
update public.shop_orders set placed_at = now() - interval '2 hours' where id = 'd1330000-0000-4000-8000-000000000002';
set local session_replication_role = origin;
select is(public.prob('hold_left'), '3200/-', 'a canceled order still holding money');
select is(public.hold_to_release('pi_FeatherShop2') ->> 'what', 'store', 'may be let go');
select is(public.hold_to_release('pi_FeatherHold'), null, 'one on a live order may not');

select public.t_as(3); set local role authenticated;
select throws_ok($$ select public.handle_money('charge:pi_FeatherShop', '') $$, '22023', 'Say what you did.', 'a mismatch is put away with a reason');
select throws_ok($$ select public.handle_money('hold_left:pi_FeatherShop2', 'looked') $$, 'P0001', 'This one needs doing, not a note.', 'and a hold can''t be');
select lives_ok($$ select public.handle_money('charge:pi_FeatherShop', 'Refunded the rest by hand') $$, 'with one, it goes');
select ok(public.money_watch()::text !~ '"charge:pi_FeatherShop"' and public.money_watch()::text ~ 'hold_left:pi_FeatherShop2', 'from the list');
reset role;
update private.stripe_facts set received_cents = 2000 where intent_id = 'pi_FeatherShop';
set local role authenticated;
select ok(public.money_watch()::text ~ '"charge:pi_FeatherShop"', 'and comes back if the number changes');
reset role;

-- ── Undo and do again ──
\ir 0133_rollback_body.sqlinc
select hasnt_function('public', 'money_watch', 'undone');
select ok(has_function_privilege('anon', 'public.create_laundry_custody(uuid)', 'execute') and has_table_privilege('anon', 'public.orders', 'truncate'), 'with what it took away put back');
\ir 0133_apply_body.sqlinc
\ir 0133_apply_body.sqlinc
select ok(not has_function_privilege('anon', 'public.create_laundry_custody(uuid)', 'execute') and not has_table_privilege('anon', 'public.orders', 'truncate'), 'and locked again, twice');
select * from finish();
rollback;
