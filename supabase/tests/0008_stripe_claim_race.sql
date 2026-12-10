-- Two sessions claim one Stripe event id at the same time.
-- pgTAP runs in one transaction, so the overlapping calls go through dblink.
-- Local database only. The committed race row is deleted before this file ends.

begin;
select plan(3);

set search_path = public, extensions;
create extension if not exists dblink;

create temp table claim_race(outcome text);

do $$
declare
  -- Local `supabase test db` only. Loopback is trust and rejects a password,
  -- while dblink requires one, so connect to this server's own address.
  -- `postgres` is the Supabase CLI's local database password, not a hosted secret.
  conn text := format(
    'host=%s port=%s dbname=%s user=postgres password=postgres',
    inet_server_addr(),
    inet_server_port(),
    current_database()
  );
  rec record;
begin
  perform dblink_connect('race_a', conn);
  perform dblink_connect('race_b', conn);
  perform dblink_exec('race_a', 'set statement_timeout = 15000');
  perform dblink_exec('race_b', 'set statement_timeout = 15000');
  perform dblink_exec('race_a', $sql$delete from public.stripe_events where id = 'evt_qa_race_claim'$sql$);
  perform dblink_send_query(
    'race_a',
    $sql$select (public.claim_stripe_event('evt_qa_race_claim', 'payment_intent.succeeded')->>'outcome')$sql$
  );
  perform dblink_send_query(
    'race_b',
    $sql$select (public.claim_stripe_event('evt_qa_race_claim', 'payment_intent.succeeded')->>'outcome')$sql$
  );
  for rec in select outcome from dblink_get_result('race_a') as x(outcome text) loop
    insert into claim_race values (rec.outcome);
  end loop;
  perform 1 from dblink_get_result('race_a') as x(outcome text);
  for rec in select outcome from dblink_get_result('race_b') as x(outcome text) loop
    insert into claim_race values (rec.outcome);
  end loop;
  perform 1 from dblink_get_result('race_b') as x(outcome text);
end $$;

select results_eq(
  'select outcome from claim_race order by outcome',
  $$ values ('claimed'::text), ('inflight'::text) $$,
  'two concurrent claim_stripe_event calls return one claimed and one inflight'
);

select is(
  (select status from public.stripe_events where id = 'evt_qa_race_claim'),
  'processing',
  'the winning claim leaves a single processing lease'
);

select is(
  dblink_exec('race_a', $sql$delete from public.stripe_events where id = 'evt_qa_race_claim'$sql$),
  'DELETE 1',
  'the committed race row is removed'
);

do $$
begin
  perform dblink_disconnect('race_a');
  perform dblink_disconnect('race_b');
end $$;

select * from finish();
rollback;
