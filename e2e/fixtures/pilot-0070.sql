-- People and pickups for a database at 0070, for e2e/pilot-day-local.mjs. Nobody here is real: 33 accounts, 20 pickups for December 31.
\set ON_ERROR_STOP on
begin;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('b0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.a(n int) returns uuid language sql immutable as $$ select ('ad000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.o(n int) returns uuid language sql immutable as $$ select ('0d000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
  select '00000000-0000-0000-0000-000000000000', pg_temp.u(n), 'authenticated', 'authenticated', 'rehearsal-' || n || '@rapidual.test', crypt('rehearsal-only', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', 'Rehearsal Person ' || n), now(), now(), '', '', '', '', false, false from generate_series(1, 33) n;
insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at, last_sign_in_at) select gen_random_uuid(), id, id::text, 'email', jsonb_build_object('sub', id::text, 'email', email), now(), now(), now() from auth.users where email like 'rehearsal-%';
update public.profiles set is_driver = true, is_washhq = true, is_admin = true where id = pg_temp.u(31);
update public.profiles set is_driver = true where id = pg_temp.u(32);
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) select pg_temp.a(n), pg_temp.u(n), 'Home', n || ' Rehearsal St', case when n <= 20 then 'Newport Beach' else 'Huntington Beach' end, 'CA', case when n <= 20 then '92660' else '92648' end, 33.62 + n / 1000.0, -117.90 from generate_series(1, 30) n;
-- 1 to 20: the December 31 Newport pickup. 21 to 25: Wednesday the 30th, Huntington Beach.
insert into public.orders (id, user_id, address_id, stage, bag_count, estimated_bag_count, per_bag_price, scheduled_for, route_id, promo_code) select pg_temp.o(n), pg_temp.u(n), pg_temp.a(n), 'scheduled', 1 + n % 4, 1 + n % 4, 7,
  (case when n <= 20 then timestamp '2026-12-31 10:00' else timestamp '2026-12-30 10:00' end) at time zone 'America/Los_Angeles', case when n <= 20 then 'oc-newport-coast' end, case when n = 3 then 'WELCOME15' end from generate_series(1, 25) n;
commit;
begin;
set local session_replication_role = replica;
-- 26 to 30: history. Counted, charged, delivered, with a tip. One canceled.
insert into public.orders (id, user_id, address_id, stage, bag_count, per_bag_price, scheduled_for, paid, payment_status, amount_cents, counted_at, tip_cents, tip_status, stripe_payment_intent_id) select ('0d000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ('b0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ('ad000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'delivered'::order_stage, 2, 7, timestamptz '2026-12-16 18:00Z', n <> 30, case n when 30 then 'payment_needed' else 'charged' end, case n when 30 then null else 1300 end, case n when 30 then null else timestamptz '2026-12-17 18:00Z' end, 0, 'none', case n when 30 then null else 'pi_rehearsal_' || n end from generate_series(26, 30) n;
insert into public.push_tokens (token, user_id, platform) select 'ExponentPushToken[rehearsal-' || n || ']', ('b0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'ios' from generate_series(1, 30) n;
commit;
-- What the last release set up. None of these is a real secret.
select vault.create_secret('rehearsal-only-0123456789abcdef0123456789', 'push_dispatch_secret') where not exists (select 1 from vault.secrets where name = 'push_dispatch_secret');
insert into private.laundry_retry (id, function_url, secret) values (1, 'https://example.supabase.co/functions/v1/stripe-retry-laundry', repeat('a', 64)) on conflict (id) do update set function_url = excluded.function_url, secret = excluded.secret;
