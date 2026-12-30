-- Undoes 0128. A stipend already written down for a driver stays theirs, and so does an accident report, so with either on file this stops. Turn the switches off instead.
do $$
begin
  if exists (select 1 from private.driver_ledger where kind = 'health') then raise exception 'Drivers have been given health stipends. Turn health_stipend off instead of removing it.'; end if;
  if to_regclass('public.driver_incidents') is not null and exists (select 1 from public.driver_incidents) then raise exception 'There are accident reports on file. Turn driver_incidents off instead of removing it.'; end if;
  execute regexp_replace(pg_get_functiondef('private.post_earnings(uuid)'::regprocedure), E'\\n  select private\\.post_health\\(p_driver\\);', '');
  execute replace(pg_get_functiondef('private.offers_allowed(uuid)'::regprocedure), 'private.gate_lack(p_driver, private.pacific_today()) is null and ', '');
  execute replace(pg_get_functiondef('private.rank_shop_drivers(uuid)'::regprocedure), ' and private.gate_lack(p.id, private.pacific_today()) is null', '');
  execute replace(pg_get_functiondef('public.autopilot_tick(timestamptz)'::regprocedure), E'\n    perform private.autopilot_notices(a.user_id, p_now);', '');
  execute replace(pg_get_functiondef('public.my_autopilot()'::regprocedure), ', ''agreed_to'', a.agreed_to, ''agreed_at'', a.agreed_at, ''price_from'', a.price_from, ''price_next'', a.price_next', '');
end;
$$;
drop trigger if exists stops_driver_papers on public.stops;
drop policy if exists "driver adds health proof" on storage.objects;
drop policy if exists "driver adds incident photos" on storage.objects;
drop policy if exists "admin reads driver benefits" on storage.objects;
drop function if exists public.save_autopilot(uuid, timestamptz, integer, text, text, boolean), public.stop_autopilot();

create or replace function private.autopilot_slots(p_user uuid)
returns table (day date, starts_at timestamptz, ends_at timestamptz, label text, route_id text)
language sql stable security definer set search_path = public
as $$
  select d.service_date, d.starts_at, d.ends_at, d.window_label, d.route_id
  from public.autopilots a cross join lateral public.available_pickup_days(a.address_id, 14) d
  where a.user_id = p_user and a.address_id is not null and extract(dow from d.service_date) = a.weekday and (d.starts_at at time zone 'America/Los_Angeles')::time = a.starts
    and (a.paused_until is null or d.service_date >= a.paused_until)
  order by d.starts_at;
$$;
create or replace function public.save_autopilot(p_address uuid, p_starts_at timestamptz, p_bags integer, p_card text, p_agreed_to text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := private.require_autopilot();
  v_day date;
begin
  if not exists (select 1 from public.addresses x where x.id = p_address and x.user_id = v_user) then raise exception 'Pick one of your addresses.' using errcode = '22023', hint = 'said'; end if;
  select d.service_date into v_day from public.available_pickup_days(p_address, 14) d where d.starts_at = p_starts_at;
  if v_day is null then raise exception 'That time isn''t open anymore. Pick another.' using errcode = 'P0001', hint = 'said'; end if;
  -- A day we added once, like a holiday week's, isn't one we can promise every week.
  if (select count(distinct d.service_date) from public.available_pickup_days(p_address, 14) d where extract(dow from d.service_date) = extract(dow from v_day)) < 2 then
    raise exception 'We only pick up that day once. Pick a day we come every week.' using errcode = 'P0001', hint = 'said'; end if;
  if p_bags is null or p_bags not between 1 and 10 then raise exception 'Choose 1 to 10 bags.' using errcode = '22023', hint = 'said'; end if;
  if p_card is null or p_card !~ '^pm_[A-Za-z0-9_]{3,80}$' then raise exception 'Add a card first.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p_agreed_to, ''))) < 20 then raise exception 'Read the terms first' using errcode = '22023'; end if;
  insert into public.autopilots as a (user_id, address_id, weekday, starts, bags, card, agreed_to) values (v_user, p_address, extract(dow from v_day)::integer, (p_starts_at at time zone 'America/Los_Angeles')::time, p_bags, p_card, left(btrim(p_agreed_to), 1000))
  on conflict (user_id) do update set address_id = excluded.address_id, weekday = excluded.weekday, starts = excluded.starts, bags = excluded.bags, card = excluded.card, active = true, paused_until = null, agreed_at = now(), agreed_to = excluded.agreed_to, updated_at = now();
  -- A week that couldn't be booked gets another try with the new details. One they skipped stays skipped.
  delete from public.autopilot_days where user_id = v_user and state = 'failed';
  perform private.tell(v_user, 'Weekly pickups are on', 'Every ' || to_char(v_day, 'FMDay') || ', ' || p_bags || case when p_bags = 1 then ' bag' else ' bags' end || '. We tell you before each one, and you can skip, pause, or stop any time.', '/recurring', 'autopilot-on-' || v_user || '-' || extract(epoch from now())::bigint);
end;
$$;
create or replace function public.stop_autopilot()
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := private.require_autopilot();
begin
  update public.autopilots set active = false, paused_until = null, updated_at = now() where user_id = v_user;
end;
$$;
create or replace function public.remind_driver_documents()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_sent integer := 0;
begin
  for r in
    select a.user_id, d.kind, d.expires, d.expires - private.pacific_today() as days
    from public.driver_applications a
    join public.profiles p on p.id = a.user_id and p.is_driver
    cross join lateral (values ('license', a.license_expires), ('insurance', a.insurance_expires)) as d(kind, expires)
    where a.status = 'approved' and d.expires is not null and d.expires - private.pacific_today() <= 30
      and not exists (select 1 from public.driver_renewals n where n.user_id = a.user_id and n.kind = d.kind and n.status = 'submitted')
  loop
    if private.tell(
      r.user_id,
      case when r.days < 0 then 'Your ' || r.kind || ' has ended'
           when r.days = 0 then 'Your ' || r.kind || ' ends today'
           else 'Your ' || r.kind || ' ends in ' || r.days || case when r.days = 1 then ' day' else ' days' end end,
      case when r.days < 0 then 'You can''t go online until you send the new one and we approve it.' else 'Send a photo of the new one so you can keep driving.' end,
      '/become-a-driver',
      concat_ws('-', 'driver-document', r.user_id, r.kind, r.expires, case when r.days < 0 then 'ended' when r.days = 0 then '0' when r.days <= 7 then '7' else '30' end)
    ) then
      v_sent := v_sent + 1;
    end if;
  end loop;
  return v_sent;
end;
$$;
create or replace function private.stop_expired_driver()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
begin
  -- Good through the last day.
  select case when a.license_expires < private.pacific_today() then 'license' else 'insurance' end into v_kind
  from public.driver_applications a
  where a.user_id = new.driver_id and a.status = 'approved'
    and (a.license_expires < private.pacific_today() or a.insurance_expires < private.pacific_today());
  if v_kind is not null then
    raise exception 'Your % has ended. Send the new one from Account to go online.', v_kind using errcode = 'P0001', hint = 'expired';
  end if;
  return new;
end;
$$;
revoke all on function public.save_autopilot(uuid, timestamptz, integer, text, text), public.stop_autopilot() from public, anon, authenticated;
grant execute on function public.save_autopilot(uuid, timestamptz, integer, text, text), public.stop_autopilot() to authenticated;
drop function if exists public.record_driver_papers(uuid, date, date, text), public.my_papers(), public.papers_board(), public.can_add_driver_file(text), public.my_health(), public.send_health_proof(date, text[]), public.benefits_board(), public.review_health_proof(uuid, date, timestamptz, boolean, text), public.save_health_premium(integer, integer, text),
  public.report_incident(jsonb, text[], uuid), public.my_incidents(), public.incident_board(), public.update_incident(uuid, text, text, text), private.stop_needs_papers(), private.papers_json(uuid), private.payout_state(uuid), private.gate_lack(uuid, date), private.papers_lack(uuid, date), private.driver_dates(uuid),
  private.post_health(uuid), private.health_quarter(uuid, date), private.own_files(text, text[], integer), private.autopilot_notices(uuid, timestamptz);
drop table if exists private.driver_incident_events, public.driver_incidents, public.driver_health_proofs, private.health_premiums, private.driver_papers, private.autopilot_agreements;
drop function if exists private.keep_incident();
alter table public.autopilots drop column if exists price_cents, drop column if exists price_next, drop column if exists price_from, drop column if exists reminded_at;
alter table private.driver_ledger drop constraint if exists driver_ledger_kind_check;
alter table private.driver_ledger add constraint driver_ledger_kind_check check (kind in ('trip', 'tip', 'cancel_fee', 'laundry', 'store', 'bundle', 'miles', 'top_up'));
delete from public.app_settings where key in ('document_gate', 'health_stipend', 'driver_incidents');
-- Photos stay if there are any. An empty folder goes.
do $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.buckets b where b.id in ('driver-health', 'driver-incidents') and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
end;
$$;
