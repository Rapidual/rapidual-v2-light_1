-- Concurrent laundry claims. The password is the psql variable dbpass,
-- supplied from the environment by scripts/race-one-charge.sh.
-- Rows are deleted before the script returns.

-- Hide the returned password. psql substitutes :'dbpass' before the server sees it.
\o /dev/null
select set_config('test.db_password', :'dbpass', false);
\o

create extension if not exists dblink;

do $$
declare
  v_pass text := current_setting('test.db_password', true);
  v_host text := host(inet_server_addr());
  v_conn text;
  v_at timestamptz;
  v_user uuid := 'c15f0000-0000-4000-8000-0000000000f1';
begin
  if v_pass is null or v_pass = '' then
    raise exception 'database password was not provided';
  end if;
  if v_host is null or v_host in ('127.0.0.1', '::1') then
    raise exception 'connect over TCP so the race sessions authenticate with a password';
  end if;
  v_conn := format(
    'host=%s port=%s dbname=%s user=%s password=%s',
    v_host, inet_server_port(), current_database(), current_user, v_pass
  );
  perform set_config('test.charge_conn', v_conn, false);

  v_at := (
    (
      (now() at time zone 'America/Los_Angeles')::date
      + (((2 - extract(dow from (now() at time zone 'America/Los_Angeles'))::int + 7) % 7))
      + case
          when extract(dow from (now() at time zone 'America/Los_Angeles'))::int = 2 then 7
          else 0
        end
    )::timestamp + time '08:30'
  ) at time zone 'America/Los_Angeles';
  perform set_config('test.race_at', v_at::text, false);
end $$;

select dblink_connect('race_admin', current_setting('test.charge_conn'));
select dblink_exec('race_admin', $c$
  delete from public.payments where order_id = 'c15f0000-0000-4000-8000-0000000000e2';
  delete from public.orders where id = 'c15f0000-0000-4000-8000-0000000000e2';
  delete from auth.users where id = 'c15f0000-0000-4000-8000-0000000000f1';
$c$);

select dblink_exec(
  'race_admin',
  format($c$
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token,
      is_sso_user, is_anonymous
    ) values (
      '00000000-0000-0000-0000-000000000000',
      'c15f0000-0000-4000-8000-0000000000f1',
      'authenticated', 'authenticated', 'guard-race@rapidual.test', 'test-not-a-login', now(),
      '{"provider":"email","providers":["email"]}', '{"full_name":"Race Customer"}',
      now(), now(), '', '', '', '', false, false
    );
    insert into public.addresses (id, user_id, line1, city, state, zip, lat, lng)
    values (
      'c15f0000-0000-4000-8000-0000000000a2',
      'c15f0000-0000-4000-8000-0000000000f1',
      '15 Race St', 'Irvine', 'CA', '92618', 33.65, -117.74
    );
    insert into public.orders (
      id, user_id, address_id, stage, bag_count, scheduled_for,
      paid, payment_status, stripe_payment_method_id
    ) values (
      'c15f0000-0000-4000-8000-0000000000e2',
      'c15f0000-0000-4000-8000-0000000000f1',
      'c15f0000-0000-4000-8000-0000000000a2',
      'washing', 2, %L,
      false, 'method_saved', 'pm_race'
    );
  $c$, current_setting('test.race_at')::timestamptz)
);

select dblink_connect('race_a', current_setting('test.charge_conn'));
select dblink_connect('race_b', current_setting('test.charge_conn'));
select dblink_exec('race_a', 'set lock_timeout = ''8s''');
select dblink_exec('race_b', 'set lock_timeout = ''8s''');
select dblink_send_query('race_a', $q$select public.claim_laundry_payment('c15f0000-0000-4000-8000-0000000000e2', 1400, 2)$q$);
select dblink_send_query('race_b', $q$select public.claim_laundry_payment('c15f0000-0000-4000-8000-0000000000e2', 1400, 2)$q$);

create temp table race_claim (conn text primary key, body jsonb);
insert into race_claim (conn, body)
select 'a', result from dblink_get_result('race_a') as t(result jsonb);
insert into race_claim (conn, body)
select 'b', result from dblink_get_result('race_b') as t(result jsonb);

do $$
declare
  v_claimed int;
  v_flight int;
  v_ids int;
  v_live int;
begin
  select count(*) into v_claimed from race_claim where body->>'action' = 'claimed';
  select count(*) into v_flight from race_claim where body->>'action' = 'in_flight';
  select count(distinct body->>'payment_id') into v_ids from race_claim;
  select count(*) into v_live
  from public.payments
  where order_id = 'c15f0000-0000-4000-8000-0000000000e2'
    and status in ('processing', 'succeeded');
  if v_claimed <> 1 or v_flight <> 1 or v_ids <> 1 or v_live <> 1 then
    raise exception 'concurrent claims claimed=% in_flight=% ids=% live=%', v_claimed, v_flight, v_ids, v_live;
  end if;
end $$;

do $$
declare
  v_action text;
  v_live int;
begin
  select body->>'action' into v_action
  from dblink(
    current_setting('test.charge_conn'),
    $q$select public.claim_laundry_payment('c15f0000-0000-4000-8000-0000000000e2', 1400, 2)$q$
  ) as t(body jsonb);
  select count(*) into v_live
  from public.payments
  where order_id = 'c15f0000-0000-4000-8000-0000000000e2'
    and status in ('processing', 'succeeded');
  if v_action is distinct from 'in_flight' or v_live <> 1 then
    raise exception 'retry action=% live=%', v_action, v_live;
  end if;
end $$;

do $$
begin
  insert into public.payments (order_id, status, amount_cents, bag_count)
  values ('c15f0000-0000-4000-8000-0000000000e2', 'processing', 1400, 2);
  raise exception 'second processing row was inserted';
exception
  when unique_violation then
    null;
end $$;

do $$
declare
  v_id uuid;
  v_key text;
  v_stored text;
  v_rows int;
  v_action text;
  v_succeeded int;
begin
  select (body->>'payment_id')::uuid into v_id
  from race_claim where body->>'action' = 'claimed';
  v_key := 'laundry-c15f0000-0000-4000-8000-0000000000e2-' || v_id::text;
  perform dblink_exec('race_admin', format(
    'do $inner$ begin perform public.attach_laundry_payment_intent(%L, %L); end $inner$',
    v_id, v_key
  ));
  perform dblink_exec('race_admin', format(
    'do $inner$ begin perform public.attach_laundry_payment_intent(%L, %L); end $inner$',
    v_id, v_key
  ));
  select stripe_payment_intent_id, count(*) over ()
    into v_stored, v_rows
  from public.payments
  where order_id = 'c15f0000-0000-4000-8000-0000000000e2';
  if v_stored is distinct from v_key or v_rows <> 1 then
    raise exception 'attach stored=% rows=%', v_stored, v_rows;
  end if;
  perform dblink_exec('race_admin', format(
    'do $inner$ begin perform public.finish_laundry_payment(%L, %L); end $inner$',
    v_id, 'succeeded'
  ));
  select body->>'action' into v_action
  from dblink(
    current_setting('test.charge_conn'),
    $q$select public.claim_laundry_payment('c15f0000-0000-4000-8000-0000000000e2', 1400, 2)$q$
  ) as t(body jsonb);
  select count(*) into v_succeeded
  from public.payments
  where order_id = 'c15f0000-0000-4000-8000-0000000000e2'
    and status = 'succeeded';
  if v_action is distinct from 'already_paid' or v_succeeded <> 1 then
    raise exception 'after success action=% succeeded=%', v_action, v_succeeded;
  end if;
end $$;

select dblink_exec('race_admin', $c$
  delete from public.payments where order_id = 'c15f0000-0000-4000-8000-0000000000e2';
  delete from public.orders where id = 'c15f0000-0000-4000-8000-0000000000e2';
  delete from auth.users where id = 'c15f0000-0000-4000-8000-0000000000f1';
$c$);
select dblink_disconnect('race_a');
select dblink_disconnect('race_b');
select dblink_disconnect('race_admin');
