-- 0128: What California asks of us before drivers and weekly pickups can grow.
--
-- * Papers. Nobody is given a stop, an offer, or a shift without a license and insurance good through that day.
--   Off: 'document_gate'. While it's off, Ops can still see who it would stop.
-- * The Prop 22 health stipend (Business and Professions Code 7454). Hours come from the same engaged time as pay.
--   Off: 'health_stipend'.
-- * Accident reports, with photos, kept whatever happens to the account. Off: 'driver_incidents'.
-- * Weekly pickups (17600 to 17606): a yes of its own, the words kept, one tap to stop, a reminder every year, and a week's
--   notice before a higher price. Part of 'autopilot', which is still off.

insert into public.app_settings (key, value) values ('document_gate', '{"enabled": false, "testers": []}'), ('health_stipend', '{"enabled": false, "testers": []}'), ('driver_incidents', '{"enabled": false, "testers": []}') on conflict (key) do nothing;

-- ── Papers ─────────────────────────────────────────────────
create table if not exists private.driver_papers (
  id bigint generated always as identity primary key, driver_id uuid not null references auth.users (id) on delete cascade,
  license_expires date not null, insurance_expires date not null, note text check (length(note) <= 300), seen_by uuid, seen_at timestamptz not null default now());
create index if not exists driver_papers_driver on private.driver_papers (driver_id, id desc);
comment on table private.driver_papers is 'For a driver we added by hand: the dates an admin read off their cards. Dates only, never a number. Rows are only added.';
alter table private.driver_papers enable row level security;
revoke all on table private.driver_papers from public, anon, authenticated;

/* The dates a person has checked: from their application and what they've sent since, or from an admin who saw the cards. */
create or replace function private.driver_dates(p_driver uuid, out license date, out insurance date)
language sql stable security definer set search_path = public
as $$
  select greatest(a.license_expires, p.license_expires), greatest(a.insurance_expires, p.insurance_expires)
  from (select 1) one left join public.driver_applications a on a.user_id = p_driver and a.status = 'approved'
  left join lateral (select x.license_expires, x.insurance_expires from private.driver_papers x where x.driver_id = p_driver order by x.id desc limit 1) p on true;
$$;
/* What's in the way of driving that day. Null when nothing is. Good through the last day. */
create or replace function private.papers_lack(p_driver uuid, p_day date)
returns text language sql stable security definer set search_path = public
as $$
  select case when d.license is null then 'no_license' when d.license < p_day then 'license_ended' when d.insurance is null then 'no_insurance' when d.insurance < p_day then 'insurance_ended' end from private.driver_dates(p_driver) d;
$$;
create or replace function private.gate_lack(p_driver uuid, p_day date)
returns text language sql stable security definer set search_path = public
as $$ select case when private.switch_on('document_gate', p_driver) then private.papers_lack(p_driver, p_day) end $$;

/* Going online. A date we know has passed always stops it, as before. With the gate on, a missing one does too. */
create or replace function private.stop_expired_driver()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v text := private.papers_lack(new.driver_id, private.pacific_today());
begin
  if v in ('license_ended', 'insurance_ended') then
    raise exception 'Your % has ended. Send the new one from Account to go online.', split_part(v, '_', 1) using errcode = 'P0001', hint = 'expired';
  elsif v is not null and private.switch_on('document_gate', new.driver_id) then
    raise exception 'We need to see your % before you can go online. Call us and we''ll sort it out.', split_part(v, '_', 2) using errcode = 'P0001', hint = 'expired';
  end if;
  return new;
end;
$$;
/* Whoever gives out the stop: Ops, an offer, a route, or the engine. Stops they already have stay theirs, and Ops is told. */
create or replace function private.stop_needs_papers()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v text;
begin
  if new.assigned_driver_id is null or new.status not in ('pending', 'enroute') then return new; end if;
  if tg_op = 'UPDATE' and new.assigned_driver_id is not distinct from old.assigned_driver_id and new.service_date <= old.service_date then return new; end if;
  v := private.gate_lack(new.assigned_driver_id, greatest(new.service_date, private.pacific_today()));
  if v is not null then
    raise exception '%', coalesce((select nullif(btrim(p.full_name), '') from public.profiles p where p.id = new.assigned_driver_id), 'That driver')
      || case v when 'no_license' then ' can''t drive yet. We haven''t checked their license.' when 'no_insurance' then ' can''t drive yet. We haven''t checked their insurance.'
        when 'license_ended' then ' can''t drive that day. Their license ends before it.' else ' can''t drive that day. Their insurance ends before it.' end using errcode = 'P0001', hint = 'said';
  end if;
  return new;
end;
$$;
drop trigger if exists stops_driver_papers on public.stops;
create trigger stops_driver_papers before insert or update of assigned_driver_id, service_date on public.stops for each row execute function private.stop_needs_papers();
-- Nobody is offered what they couldn't take.
do $$
declare
  v_src text := pg_get_functiondef('private.offers_allowed(uuid)'::regprocedure);
  v_rank text := pg_get_functiondef('private.rank_shop_drivers(uuid)'::regprocedure);
begin
  if position('gate_lack' in v_src) = 0 then
    if v_src !~ '\mselect case private\.on_demand' then raise exception 'offers_allowed is not the version this migration knows'; end if;
    execute replace(v_src, 'select case private.on_demand', 'select private.gate_lack(p_driver, private.pacific_today()) is null and case private.on_demand');
  end if;
  if position('gate_lack' in v_rank) = 0 then
    if position('from public.profiles p where p.is_driver' in v_rank) = 0 then raise exception 'rank_shop_drivers is not the version this migration knows'; end if;
    execute replace(v_rank, 'from public.profiles p where p.is_driver', 'from public.profiles p where p.is_driver and private.gate_lack(p.id, private.pacific_today()) is null');
  end if;
end;
$$;

/* An admin read the dates off the cards themselves. */
create or replace function public.record_driver_papers(p_driver uuid, p_license date, p_insurance date, p_note text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_driver = auth.uid() then raise exception 'Someone else has to check yours.' using errcode = '42501', hint = 'said'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_driver and p.is_driver) then raise exception 'They aren''t a driver.' using errcode = '22023', hint = 'said'; end if;
  if p_license is null or p_insurance is null or least(p_license, p_insurance) < private.pacific_today() then raise exception 'That date has passed.' using errcode = '22023', hint = 'said'; end if;
  if greatest(p_license, p_insurance) > private.pacific_today() + 4000 then raise exception 'Check the year on that date.' using errcode = '22023', hint = 'said'; end if;
  insert into private.driver_papers (driver_id, license_expires, insurance_expires, note, seen_by) values (p_driver, p_license, p_insurance, nullif(left(btrim(p_note), 300), ''), auth.uid());
end;
$$;
/* Whether Stripe can pay them: ready, needs_info, none, or off. */
create or replace function private.payout_state(p_driver uuid)
returns text language sql stable security definer set search_path = public
as $$ select case when private.payouts_mode() = 'off' then 'off' else coalesce((select case when a.ready then 'ready' else 'needs_info' end from private.driver_payout_accounts a where a.driver_id = p_driver and a.live = (private.payouts_mode() = 'live')), 'none') end $$;
create or replace function private.papers_json(p_driver uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('license', d.license, 'insurance', d.insurance, 'lack', private.papers_lack(p_driver, private.pacific_today()), 'gate', private.switch_on('document_gate', p_driver), 'payout', private.payout_state(p_driver),
    'applied', exists (select 1 from public.driver_applications a where a.user_id = p_driver and a.status = 'approved'),
    'waiting', coalesce((select jsonb_agg(r.kind order by r.kind) from public.driver_renewals r where r.user_id = p_driver and r.status = 'submitted'), '[]')) from private.driver_dates(p_driver) d;
$$;
create or replace function public.my_papers()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_driver) then raise exception 'Drivers only' using errcode = '42501'; end if;
  return private.papers_json(auth.uid());
end;
$$;
create or replace function public.papers_board()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object('on', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'document_gate'), false), 'today', private.pacific_today(),
    'drivers', coalesce((select jsonb_agg(private.papers_json(p.id) || jsonb_build_object('driver_id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'Driver'), 'phone', p.phone,
      -- Theirs already, on a day their papers don't cover.
      'stops', (select count(*) from public.stops s where s.assigned_driver_id = p.id and s.status in ('pending', 'enroute') and s.service_date >= private.pacific_today() and private.papers_lack(p.id, s.service_date) is not null)) order by p.full_name, p.id)
      from public.profiles p where p.is_driver), '[]'));
end;
$$;

/* Once each at 30 days, 7 days, the last day, and the day after. Now for drivers we added by hand too, and Ops hears when someone with stops can't take them. */
create or replace function public.remind_driver_documents()
returns integer language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_sent integer := 0;
begin
  for r in
    select p.id as user_id, d.kind, d.expires, d.expires - private.pacific_today() as days, exists (select 1 from public.driver_applications a where a.user_id = p.id and a.status = 'approved') as applied,
      coalesce(nullif(btrim(p.full_name), ''), 'A driver') as name
    from public.profiles p cross join lateral private.driver_dates(p.id) x cross join lateral (values ('license', x.license), ('insurance', x.insurance)) as d(kind, expires)
    where p.is_driver and d.expires is not null and d.expires - private.pacific_today() <= 30
      and not exists (select 1 from public.driver_renewals n where n.user_id = p.id and n.kind = d.kind and n.status = 'submitted')
  loop
    if private.tell(
      r.user_id,
      case when r.days < 0 then 'Your ' || r.kind || ' has ended'
           when r.days = 0 then 'Your ' || r.kind || ' ends today'
           else 'Your ' || r.kind || ' ends in ' || r.days || case when r.days = 1 then ' day' else ' days' end end,
      case when r.days < 0 and r.applied then 'You can''t go online until you send the new one and we approve it.' when r.days < 0 then 'You can''t go online until we see the new one. Call us.'
        when r.applied then 'Send a photo of the new one so you can keep driving.' else 'Show us the new one so you can keep driving.' end,
      case when r.applied then '/become-a-driver' else '/papers' end,
      concat_ws('-', 'driver-document', r.user_id, r.kind, r.expires, case when r.days < 0 then 'ended' when r.days = 0 then '0' when r.days <= 7 then '7' else '30' end)
    ) then
      v_sent := v_sent + 1;
      if r.days <= 7 then
        perform private.tell(p.id, r.name || case when r.days < 0 then ' can''t drive' else '''s ' || r.kind || ' ends soon' end, case when r.days < 0 then 'Their ' || r.kind || ' ended. Give their stops to someone else.' else 'It ends ' || to_char(r.expires, 'FMMon FMDD') || '.' end,
          '/driver-records/papers', concat_ws('-', 'papers', p.id, r.user_id, r.kind, r.expires, case when r.days < 0 then 'ended' else '7' end)) from public.profiles p where p.is_admin;
      end if;
    end if;
  end loop;
  return v_sent;
end;
$$;

-- ── Health stipend ─────────────────────────────────────────
create table if not exists private.health_premiums (
  year integer primary key check (year between 2026 and 2100), monthly_cents integer not null check (monthly_cents between 10000 and 500000), source text not null check (length(source) between 5 and 300), made_by uuid, made_at timestamptz not null default now());
comment on table private.health_premiums is 'The average monthly bronze premium Covered California publishes by September 1 for the next year.';
insert into private.health_premiums (year, monthly_cents, source) values
  (2026, 70600, 'Covered California, Proposition 22 Average Bronze Premium 2026, September 1, 2025'),
  (2027, 79200, 'Covered California, Proposition 22 Average Bronze Premium 2027, September 1, 2026') on conflict (year) do nothing;
create table if not exists public.driver_health_proofs (
  driver_id uuid not null references auth.users (id) on delete cascade, quarter date not null check (quarter = date_trunc('quarter', quarter)::date), photos text[] not null check (cardinality(photos) between 1 and 3),
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'returned')), note text check (length(note) <= 500), sent_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by uuid, primary key (driver_id, quarter));
comment on table public.driver_health_proofs is 'Proof they had a health plan that quarter. Written only by the functions in 0128. Photos go with the account.';
alter table private.health_premiums enable row level security;
alter table public.driver_health_proofs enable row level security;
revoke all on table private.health_premiums, public.driver_health_proofs from public, anon, authenticated;
grant all on table public.driver_health_proofs to service_role;

alter table private.driver_ledger drop constraint if exists driver_ledger_kind_check;
alter table private.driver_ledger add constraint driver_ledger_kind_check check (kind in ('trip', 'tip', 'cancel_fee', 'laundry', 'store', 'bundle', 'miles', 'top_up', 'health'));

/* One driver, one calendar quarter. 25 hours a week pays 82% of the premium for each month, and 15 pays half of that. */
create or replace function private.health_quarter(p_driver uuid, p_quarter date)
returns jsonb language sql stable security definer set search_path = public
as $$
  with q as (select p_quarter as starts, (p_quarter + interval '3 months')::date - 1 as ends, private.pacific_today() as today),
  t as (select q.*, (q.ends - q.starts + 1) / 7.0 as weeks, coalesce((select sum(e.minutes) from private.engaged_days(p_driver, q.starts, least(q.ends, q.today)) e), 0)::integer as minutes,
    (select h.monthly_cents from private.health_premiums h where h.year = extract(year from q.starts)) as premium from q),
  w as (select t.*, case when t.minutes >= 25 * 60 * t.weeks then 100 when t.minutes >= 15 * 60 * t.weeks then 50 else 0 end as tier from t)
  select jsonb_build_object('quarter', w.starts, 'ends', w.ends, 'closed', w.ends < w.today, 'minutes', w.minutes, 'half_minutes', ceil(15 * 60 * w.weeks), 'full_minutes', ceil(25 * 60 * w.weeks), 'weekly_hours', round(w.minutes / 60.0 / w.weeks, 1),
    'tier', w.tier, 'half_cents', 3 * ceil(w.premium * 0.41), 'full_cents', 3 * ceil(w.premium * 0.82), 'amount_cents', case w.tier when 100 then 3 * ceil(w.premium * 0.82) when 50 then 3 * ceil(w.premium * 0.41) else 0 end,
    'last_day', w.ends + 30, 'pay_by', greatest(w.ends, (r.sent_at at time zone 'America/Los_Angeles')::date) + 15,
    'proof', case when r.driver_id is not null then jsonb_build_object('status', r.status, 'note', r.note, 'sent_at', r.sent_at) end,
    'paid', (select jsonb_build_object('cents', l.amount_cents, 'at', l.earned_at) from private.driver_ledger l where l.source = 'health:' || p_driver || ':' || w.starts))
  from w left join public.driver_health_proofs r on r.driver_id = p_driver and r.quarter = w.starts;
$$;
/* Once the quarter is over and the proof is good, it's owed. */
create or replace function private.post_health(p_driver uuid default null)
returns void language sql security definer set search_path = public
as $$
  insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at)
  select r.driver_id, 'health', (h.q ->> 'amount_cents')::integer, 'health:' || r.driver_id || ':' || r.quarter, now()
  from public.driver_health_proofs r cross join lateral (select private.health_quarter(r.driver_id, r.quarter) as q) h
  where r.status = 'approved' and (p_driver is null or r.driver_id = p_driver) and private.switch_on('health_stipend', r.driver_id) and (h.q ->> 'closed')::boolean and (h.q ->> 'amount_cents')::integer > 0
  on conflict (source) do nothing;
$$;
do $$
declare
  v_src text := pg_get_functiondef('private.post_earnings(uuid)'::regprocedure);
begin
  if position('post_health' in v_src) = 0 then
    if v_src !~ 'select private\.post_route_pay\(p_driver\);\s*\$function\$' then raise exception 'post_earnings is not the version this migration knows'; end if;
    execute replace(v_src, 'select private.post_route_pay(p_driver);', E'select private.post_route_pay(p_driver);\n  select private.post_health(p_driver);');
  end if;
end;
$$;

/* A driver's own upload folder, and only while it's on for them. */
create or replace function public.can_add_driver_file(p_key text)
returns boolean language sql stable security definer set search_path = public
as $$ select p_key in ('health_stipend', 'driver_incidents') and private.switch_on(p_key, auth.uid()) and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_driver) $$;
insert into storage.buckets (id, name, public) values ('driver-health', 'driver-health', false), ('driver-incidents', 'driver-incidents', false) on conflict (id) do nothing;
do $$
begin
  if (select count(*) from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name in ('file_size_limit', 'allowed_mime_types')) = 2 then
    execute $q$update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg', 'image/png'] where id in ('driver-health', 'driver-incidents')$q$;
  end if;
end $$;
drop policy if exists "driver adds health proof" on storage.objects;
create policy "driver adds health proof" on storage.objects for insert to authenticated with check (bucket_id = 'driver-health' and (storage.foldername(name))[1] = auth.uid()::text and public.can_add_driver_file('health_stipend'));
drop policy if exists "driver adds incident photos" on storage.objects;
create policy "driver adds incident photos" on storage.objects for insert to authenticated with check (bucket_id = 'driver-incidents' and (storage.foldername(name))[1] = auth.uid()::text and public.can_add_driver_file('driver_incidents'));
drop policy if exists "admin reads driver benefits" on storage.objects;
create policy "admin reads driver benefits" on storage.objects for select to authenticated using (bucket_id in ('driver-health', 'driver-incidents') and public.is_admin());
create or replace function private.own_files(p_bucket text, p_paths text[], p_max integer)
returns boolean language sql stable security definer set search_path = public
as $$
  select cardinality(coalesce(p_paths, '{}')) <= p_max and not exists (select 1 from unnest(p_paths) as x(path) where x.path is null or x.path not like auth.uid()::text || '/%' or position('..' in x.path) > 0
    or not exists (select 1 from storage.objects o where o.bucket_id = p_bucket and o.name = x.path));
$$;

create or replace function public.my_health()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_now date := date_trunc('quarter', private.pacific_today())::date;
  v_before date := (date_trunc('quarter', private.pacific_today()) - interval '3 months')::date;
begin
  if not public.can_add_driver_file('health_stipend') then return jsonb_build_object('on', false); end if;
  return jsonb_build_object('on', true, 'now', private.health_quarter(auth.uid(), v_now), 'before', case when extract(year from v_before) >= 2026 then private.health_quarter(auth.uid(), v_before) end);
end;
$$;
create or replace function public.send_health_proof(p_quarter date, p_photos text[])
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_ends date := (p_quarter + interval '3 months')::date - 1;
begin
  if not public.can_add_driver_file('health_stipend') then raise exception 'This isn''t open yet.' using errcode = '42501', hint = 'said'; end if;
  if p_quarter is null or p_quarter <> date_trunc('quarter', p_quarter)::date or p_quarter > private.pacific_today() then raise exception 'That quarter hasn''t started.' using errcode = '22023', hint = 'said'; end if;
  if private.pacific_today() > v_ends + 30 then raise exception 'That quarter has closed. Call us if you think it shouldn''t have.' using errcode = '22023', hint = 'said'; end if;
  if cardinality(coalesce(p_photos, '{}')) = 0 or not private.own_files('driver-health', p_photos, 3) then raise exception 'A photo is missing. Add it again.' using errcode = '22023', hint = 'said'; end if;
  insert into public.driver_health_proofs as r (driver_id, quarter, photos) values (auth.uid(), p_quarter, p_photos)
  on conflict (driver_id, quarter) do update set photos = excluded.photos, status = 'submitted', note = null, sent_at = now(), reviewed_at = null, reviewed_by = null where r.status <> 'approved';
  if not found then raise exception 'We already have this one, and it''s approved.' using errcode = 'P0001', hint = 'said'; end if;
  perform private.tell(p.id, 'A driver sent health coverage', 'Check it to pay their stipend.', '/driver-records/health', 'health-' || p.id || '-' || auth.uid() || '-' || extract(epoch from now())::bigint) from public.profiles p where p.is_admin;
end;
$$;
create or replace function public.benefits_board()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_now date := date_trunc('quarter', private.pacific_today())::date;
  v_before date := (date_trunc('quarter', private.pacific_today()) - interval '3 months')::date;
  v_year integer := extract(year from private.pacific_today());
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object('on', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'health_stipend'), false), 'today', private.pacific_today(),
    'premiums', (select jsonb_agg(jsonb_build_object('year', h.year, 'monthly_cents', h.monthly_cents, 'source', h.source) order by h.year) from private.health_premiums h where h.year >= v_year),
    -- Published by September 1. Asked for from then on.
    'needs_year', case when private.pacific_today() >= make_date(v_year, 9, 1) and not exists (select 1 from private.health_premiums h where h.year = v_year + 1) then v_year + 1 end,
    'quarters', (select jsonb_agg(jsonb_build_object('quarter', q.starts, 'drivers', coalesce((select jsonb_agg(private.health_quarter(p.id, q.starts) || jsonb_build_object('driver_id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'Driver'), 'on', private.switch_on('health_stipend', p.id),
        'photos', coalesce((select to_jsonb(r.photos) from public.driver_health_proofs r where r.driver_id = p.id and r.quarter = q.starts), '[]')) order by p.full_name, p.id)
        from public.profiles p where p.is_driver or exists (select 1 from public.driver_health_proofs r where r.driver_id = p.id and r.quarter = q.starts)), '[]')) order by q.starts desc) from unnest(array[v_now, v_before]) as q(starts) where extract(year from q.starts) >= 2026));
end;
$$;
/* p_sent_at is the one the admin looked at. */
create or replace function public.review_health_proof(p_driver uuid, p_quarter date, p_sent_at timestamptz, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare
  r public.driver_health_proofs;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_driver = auth.uid() then raise exception 'Someone else has to check yours.' using errcode = '42501', hint = 'said'; end if;
  select * into r from public.driver_health_proofs where driver_id = p_driver and quarter = p_quarter for update;
  if r.driver_id is null or r.sent_at is distinct from p_sent_at then raise exception 'They sent a newer one. Refresh to see it.' using errcode = 'P0001', hint = 'said'; end if;
  if r.status = (case when p_approve then 'approved' else 'returned' end) then return; end if;
  if r.status <> 'submitted' then raise exception 'This one is already decided.' using errcode = 'P0001', hint = 'said'; end if;
  if not coalesce(p_approve, false) and v_note is null then raise exception 'Tell them what to fix.' using errcode = '22023', hint = 'said'; end if;
  update public.driver_health_proofs set status = case when p_approve then 'approved' else 'returned' end, note = v_note, reviewed_at = now(), reviewed_by = auth.uid() where driver_id = p_driver and quarter = p_quarter;
  if p_approve then perform private.post_health(p_driver); end if;
  -- The health plan stays out of the notification.
  perform private.tell(p_driver, case when p_approve then 'Your coverage is approved' else 'Your coverage photo needs another look' end, case when p_approve then 'Open Health stipend to see what you''ll get.' else 'Open Health stipend to see why.' end, '/benefits', 'health-said-' || p_driver || '-' || p_quarter || '-' || extract(epoch from r.sent_at)::bigint);
end;
$$;
create or replace function public.save_health_premium(p_year integer, p_cents integer, p_source text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_year is null or p_year not between extract(year from private.pacific_today())::integer and extract(year from private.pacific_today())::integer + 1 then raise exception 'Save this year''s or next year''s.' using errcode = '22023', hint = 'said'; end if;
  if p_cents is null or p_cents not between 10000 and 500000 then raise exception 'That should be a month''s premium, like $792.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p_source, ''))) < 5 then raise exception 'Say where the number came from.' using errcode = '22023', hint = 'said'; end if;
  if exists (select 1 from private.driver_ledger l where l.kind = 'health' and l.source like '%:' || p_year || '-%') then raise exception 'Stipends have been paid from that year''s number, so it can''t change here.' using errcode = 'P0001', hint = 'said'; end if;
  insert into private.health_premiums (year, monthly_cents, source, made_by) values (p_year, p_cents, left(btrim(p_source), 300), auth.uid()) on conflict (year) do update set monthly_cents = excluded.monthly_cents, source = excluded.source, made_by = excluded.made_by, made_at = now();
end;
$$;

-- ── Accidents ──────────────────────────────────────────────
create table if not exists public.driver_incidents (
  id uuid primary key default gen_random_uuid(), driver_id uuid not null, driver_name text, request_id uuid not null, happened_at timestamptz not null,
  kind text not null check (kind in ('crash', 'injury', 'property', 'threat', 'other')), hurt text not null check (hurt in ('nobody', 'me', 'someone_else', 'both')), care boolean not null default false, police boolean not null default false,
  place text not null check (length(place) between 3 and 300), details text not null check (length(details) between 10 and 4000), others text check (length(others) <= 1000), photos text[] not null default '{}' check (cardinality(photos) <= 6),
  -- What our own records say about that moment. An insurer asks this first.
  online boolean not null, stop_id uuid, doing text not null check (doing in ('stop', 'waiting', 'offline')),
  status text not null default 'new' check (status in ('new', 'insurer', 'closed')), claim_number text check (length(claim_number) <= 80), created_at timestamptz not null default now(), unique (driver_id, request_id));
comment on table public.driver_incidents is 'What the driver said, never edited. No link to the account, so a report outlives it.';
create table if not exists private.driver_incident_events (id bigint generated always as identity primary key, incident_id uuid not null references public.driver_incidents (id) on delete restrict, status text not null, claim_number text, note text, made_by uuid, at timestamptz not null default now());
alter table public.driver_incidents enable row level security;
alter table private.driver_incident_events enable row level security;
revoke all on table public.driver_incidents, private.driver_incident_events from public, anon, authenticated;
grant all on table public.driver_incidents to service_role;
create or replace function private.keep_incident()
returns trigger language plpgsql set search_path = public
as $$
begin
  if tg_op = 'DELETE' then raise exception 'A report can''t be deleted' using errcode = '42501'; end if;
  if to_jsonb(new) - 'status' - 'claim_number' is distinct from to_jsonb(old) - 'status' - 'claim_number' then raise exception 'What the driver reported can''t be changed' using errcode = '42501'; end if;
  return new;
end;
$$;
drop trigger if exists driver_incidents_keep on public.driver_incidents;
create trigger driver_incidents_keep before update or delete on public.driver_incidents for each row execute function private.keep_incident();

create or replace function public.report_incident(p jsonb, p_photos text[], p_request uuid)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_at timestamptz := (p ->> 'happened_at')::timestamptz;
  v_online boolean; v_stop uuid;
begin
  if not public.can_add_driver_file('driver_incidents') then raise exception 'This isn''t open yet.' using errcode = '42501', hint = 'said'; end if;
  select i.id into v_id from public.driver_incidents i where i.driver_id = auth.uid() and i.request_id = p_request;
  if v_id is not null then return v_id; end if;
  if p_request is null then raise exception 'Try again' using errcode = '22023'; end if;
  if v_at is null or v_at > now() + interval '5 minutes' then raise exception 'Choose when it happened.' using errcode = '22023', hint = 'said'; end if;
  if coalesce(p ->> 'kind', '') not in ('crash', 'injury', 'property', 'threat', 'other') or coalesce(p ->> 'hurt', '') not in ('nobody', 'me', 'someone_else', 'both') then raise exception 'Choose what happened, and if anyone is hurt.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p ->> 'place', ''))) < 3 then raise exception 'Say where it happened.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p ->> 'details', ''))) < 10 then raise exception 'Say what happened, in a sentence or two.' using errcode = '22023', hint = 'said'; end if;
  if not private.own_files('driver-incidents', p_photos, 6) then raise exception 'A photo is missing. Add it again.' using errcode = '22023', hint = 'said'; end if;
  v_online := exists (select 1 from public.driver_shifts s where s.driver_id = auth.uid() and s.started_at <= v_at and (s.ended_at is null or s.ended_at >= v_at));
  select s.id into v_stop from public.stops s where s.assigned_driver_id = auth.uid() and s.accepted_at <= v_at and coalesce(s.completed_at, case when s.status in ('pending', 'enroute') then 'infinity'::timestamptz end) >= v_at order by (s.status = 'enroute') desc, s.seq limit 1;
  insert into public.driver_incidents (driver_id, driver_name, request_id, happened_at, kind, hurt, care, police, place, details, others, photos, online, stop_id, doing)
  values (auth.uid(), (select p2.full_name from public.profiles p2 where p2.id = auth.uid()), p_request, v_at, p ->> 'kind', p ->> 'hurt', coalesce((p ->> 'care')::boolean, false), coalesce((p ->> 'police')::boolean, false), left(btrim(p ->> 'place'), 300), left(btrim(p ->> 'details'), 4000), nullif(left(btrim(p ->> 'others'), 1000), ''), coalesce(p_photos, '{}'),
    v_online, v_stop, case when v_stop is not null then 'stop' when v_online then 'waiting' else 'offline' end) returning id into v_id;
  insert into private.driver_incident_events (incident_id, status, made_by) values (v_id, 'new', auth.uid());
  perform private.tell(a.id, case when p ->> 'hurt' = 'nobody' then 'A driver reported an accident' else 'A driver reported an accident, and someone may be hurt' end, 'Open it now.', '/driver-records/accidents', 'incident-' || v_id || '-' || a.id) from public.profiles a where a.is_admin;
  return v_id;
end;
$$;
create or replace function public.my_incidents()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.can_add_driver_file('driver_incidents') then return jsonb_build_object('on', false); end if;
  return jsonb_build_object('on', true, 'insurer', (select nullif(s.value ->> 'insurer', '') from public.app_settings s where s.key = 'driver_incidents'), 'insurer_phone', (select nullif(s.value ->> 'insurer_phone', '') from public.app_settings s where s.key = 'driver_incidents'),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'at', i.happened_at, 'kind', i.kind, 'status', i.status, 'claim_number', i.claim_number) order by i.happened_at desc) from public.driver_incidents i where i.driver_id = auth.uid()), '[]'));
end;
$$;
create or replace function public.incident_board()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object('on', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'driver_incidents'), false),
    'reports', coalesce((select jsonb_agg(to_jsonb(i) - 'request_id' || jsonb_build_object('phone', p.phone, 'stop', (select concat_ws(', ', s.kind, s.address_line) from public.stops s where s.id = i.stop_id),
      'log', (select jsonb_agg(jsonb_build_object('status', e.status, 'note', e.note, 'claim_number', e.claim_number, 'by', b.full_name, 'at', e.at) order by e.id) from private.driver_incident_events e left join public.profiles b on b.id = e.made_by where e.incident_id = i.id)) order by (i.status = 'closed'), i.created_at desc)
      from (select * from public.driver_incidents order by created_at desc limit 200) i left join public.profiles p on p.id = i.driver_id), '[]'));
end;
$$;
create or replace function public.update_incident(p_id uuid, p_status text, p_claim text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare
  i public.driver_incidents;
  v_claim text := nullif(left(btrim(coalesce(p_claim, '')), 80), '');
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if coalesce(p_status, '') not in ('new', 'insurer', 'closed') then raise exception 'Unknown status' using errcode = '22023'; end if;
  select * into i from public.driver_incidents where id = p_id for update;
  if i.id is null then raise exception 'That report is gone' using errcode = '22023'; end if;
  if p_status = 'closed' and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Say how it ended.' using errcode = '22023', hint = 'said'; end if;
  update public.driver_incidents set status = p_status, claim_number = coalesce(v_claim, claim_number) where id = p_id;
  insert into private.driver_incident_events (incident_id, status, claim_number, note, made_by) values (p_id, p_status, v_claim, nullif(left(btrim(p_note), 1000), ''), auth.uid());
  if p_status <> i.status and exists (select 1 from auth.users u where u.id = i.driver_id) then
    perform private.tell(i.driver_id, case p_status when 'insurer' then 'Your report is with the insurer' when 'closed' then 'Your report is closed' else 'Your report is open again' end, 'Open it to see more.', '/incident', 'incident-said-' || p_id || '-' || (select max(e.id) from private.driver_incident_events e where e.incident_id = p_id));
  end if;
end;
$$;

-- ── Weekly pickups ─────────────────────────────────────────
alter table public.autopilots add column if not exists price_cents integer, add column if not exists price_next integer, add column if not exists price_from date, add column if not exists reminded_at timestamptz;
create table if not exists private.autopilot_agreements (
  id bigint generated always as identity primary key, user_id uuid not null, agreed_at timestamptz not null default now(), words text not null, bags integer not null, price_cents integer not null, ended_at timestamptz, ended_by text check (ended_by in ('stopped', 'changed')));
create index if not exists autopilot_agreements_user on private.autopilot_agreements (user_id, id desc);
comment on table private.autopilot_agreements is 'Proof of each yes. Kept 3 years, or a year after it ends, whichever is later. No link to the account, so deleting one doesn''t lose it.';
alter table private.autopilot_agreements enable row level security;
revoke all on table private.autopilot_agreements from public, anon, authenticated;

create or replace function private.autopilot_slots(p_user uuid)
returns table (day date, starts_at timestamptz, ends_at timestamptz, label text, route_id text)
language sql stable security definer set search_path = public
as $$
  select d.service_date, d.starts_at, d.ends_at, d.window_label, d.route_id
  from public.autopilots a cross join lateral public.available_pickup_days(a.address_id, 14) d
  where a.user_id = p_user and a.address_id is not null and extract(dow from d.service_date) = a.weekday and (d.starts_at at time zone 'America/Los_Angeles')::time = a.starts
    and (a.paused_until is null or d.service_date >= a.paused_until)
    -- Nothing is booked at a higher price until they've had their week's notice.
    and (a.price_from is null or d.service_date >= a.price_from)
  order by d.starts_at;
$$;
drop function if exists public.save_autopilot(uuid, timestamptz, integer, text, text);
/* p_consent is the box they checked, apart from anything else on the screen. */
create or replace function public.save_autopilot(p_address uuid, p_starts_at timestamptz, p_bags integer, p_card text, p_agreed_to text, p_consent boolean default false)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid := private.require_autopilot();
  v_day date;
  v_cents integer;
begin
  if p_consent is distinct from true then raise exception 'Check the box to agree first.' using errcode = '22023', hint = 'said'; end if;
  if not exists (select 1 from public.addresses x where x.id = p_address and x.user_id = v_user) then raise exception 'Pick one of your addresses.' using errcode = '22023', hint = 'said'; end if;
  select d.service_date into v_day from public.available_pickup_days(p_address, 14) d where d.starts_at = p_starts_at;
  if v_day is null then raise exception 'That time isn''t open anymore. Pick another.' using errcode = 'P0001', hint = 'said'; end if;
  -- A day we added once, like a holiday week's, isn't one we can promise every week.
  if (select count(distinct d.service_date) from public.available_pickup_days(p_address, 14) d where extract(dow from d.service_date) = extract(dow from v_day)) < 2 then
    raise exception 'We only pick up that day once. Pick a day we come every week.' using errcode = 'P0001', hint = 'said'; end if;
  if p_bags is null or p_bags not between 1 and 10 then raise exception 'Choose 1 to 10 bags.' using errcode = '22023', hint = 'said'; end if;
  if p_card is null or p_card !~ '^pm_[A-Za-z0-9_]{3,80}$' then raise exception 'Add a card first.' using errcode = '22023', hint = 'said'; end if;
  if length(btrim(coalesce(p_agreed_to, ''))) < 20 then raise exception 'Read the terms first' using errcode = '22023'; end if;
  -- The words they agreed to have to say what it costs today.
  v_cents := p_bags * private.bag_tier_cents(p_bags);
  if position('$' || to_char(v_cents / 100.0, 'FM990.00') in p_agreed_to) = 0 then raise exception 'The price has changed. Close the app, open it, and look again.' using errcode = 'P0001', hint = 'said'; end if;
  update private.autopilot_agreements set ended_at = now(), ended_by = 'changed' where user_id = v_user and ended_at is null;
  insert into private.autopilot_agreements (user_id, words, bags, price_cents) values (v_user, left(btrim(p_agreed_to), 2000), p_bags, v_cents);
  insert into public.autopilots as a (user_id, address_id, weekday, starts, bags, card, agreed_to, price_cents) values (v_user, p_address, extract(dow from v_day)::integer, (p_starts_at at time zone 'America/Los_Angeles')::time, p_bags, p_card, left(btrim(p_agreed_to), 2000), v_cents)
  on conflict (user_id) do update set address_id = excluded.address_id, weekday = excluded.weekday, starts = excluded.starts, bags = excluded.bags, card = excluded.card, active = true, paused_until = null, agreed_at = now(), agreed_to = excluded.agreed_to, updated_at = now(),
    price_cents = excluded.price_cents, price_next = null, price_from = null, reminded_at = null;
  -- A week that couldn't be booked gets another try with the new details. One they skipped stays skipped.
  delete from public.autopilot_days where user_id = v_user and state = 'failed';
  -- Something to keep: the terms, and how to stop.
  perform private.tell(v_user, 'Weekly pickups are on', left(btrim(p_agreed_to), 2000), '/recurring', 'autopilot-on-' || v_user || '-' || extract(epoch from now())::bigint);
end;
$$;
drop function if exists public.stop_autopilot();
/* One tap, any time, even if we've turned weekly pickups off. What's booked comes off too, unless a driver has it. Says what still comes. */
create or replace function public.stop_autopilot()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_still date;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('autopilot:' || auth.uid(), 0));
  update public.autopilots set active = false, paused_until = null, price_next = null, price_from = null, updated_at = now() where user_id = auth.uid() and active;
  if not found then return jsonb_build_object('stopped', true, 'still', null); end if;
  update private.autopilot_agreements set ended_at = now(), ended_by = 'stopped' where user_id = auth.uid() and ended_at is null;
  delete from public.orders o using public.autopilot_days d where d.user_id = auth.uid() and d.order_id = o.id and o.user_id = auth.uid() and o.stage = 'scheduled'
    and not exists (select 1 from public.stops s where s.order_id = o.id and s.kind = 'laundry_pickup' and (s.status <> 'pending' or s.accepted_at is not null));
  select min(d.day) into v_still from public.autopilot_days d join public.orders o on o.id = d.order_id where d.user_id = auth.uid() and o.stage = 'scheduled';
  perform private.tell(auth.uid(), 'Weekly pickups are off', case when v_still is null then 'Nothing else will be booked or charged.' else 'Your driver already has ' || to_char(v_still, 'FMDay') || '''s pickup, so that one still comes. Nothing after it will be booked or charged.' end, '/recurring', 'autopilot-off-' || auth.uid() || '-' || extract(epoch from now())::bigint);
  return jsonb_build_object('stopped', true, 'still', v_still);
end;
$$;
/* The yearly reminder, and at least a week's notice of a higher price. A lower one just starts. */
create or replace function private.autopilot_notices(p_user uuid, p_now timestamptz)
returns void language plpgsql security definer set search_path = public
as $$
declare
  a public.autopilots;
  v_today date := (p_now at time zone 'America/Los_Angeles')::date;
  v_now integer;
  v_bags text;
begin
  select * into a from public.autopilots where user_id = p_user for update;
  v_now := a.bags * private.bag_tier_cents(a.bags);
  v_bags := a.bags || case when a.bags = 1 then ' bag' else ' bags' end;
  if a.price_from is not null and v_today >= a.price_from then
    update public.autopilots set price_cents = price_next, price_next = null, price_from = null where user_id = p_user returning * into a;
  end if;
  if a.price_cents is null or v_now < a.price_cents then
    update public.autopilots set price_cents = v_now, price_next = null, price_from = null where user_id = p_user;
  elsif v_now > a.price_cents and a.price_next is distinct from v_now then
    update public.autopilots set price_next = v_now, price_from = v_today + 8 where user_id = p_user;
    perform private.tell(p_user, 'Your weekly pickup price is changing', 'From ' || to_char(v_today + 8, 'FMDay, FMMonth FMDD') || ', ' || v_bags || case when a.bags = 1 then ' is $' else ' are $' end || to_char(v_now / 100.0, 'FM990.00') || ', up from $' || to_char(a.price_cents / 100.0, 'FM990.00') || '. We won''t book a weekly pickup before then. To stop, open Weekly pickups and tap Stop.', '/recurring', 'autopilot-price-' || p_user || '-' || v_now || '-' || v_today);
  end if;
  if coalesce(a.reminded_at, a.agreed_at) < p_now - interval '11 months' then
    update public.autopilots set reminded_at = p_now where user_id = p_user;
    perform private.tell(p_user, 'You have weekly pickups', 'Every week, ' || v_bags || ', $' || to_char(coalesce(a.price_next, a.price_cents, v_now) / 100.0, 'FM990.00') || ' each time at today''s price. To stop, open Weekly pickups and tap Stop.', '/recurring', 'autopilot-year-' || p_user || '-' || v_today);
  end if;
end;
$$;
do $$
declare
  v_tick text := pg_get_functiondef('public.autopilot_tick(timestamptz)'::regprocedure);
  v_mine text := pg_get_functiondef('public.my_autopilot()'::regprocedure);
begin
  if position('autopilot_notices' in v_tick) = 0 then
    if position(E'loop\n    v_bags := ' in v_tick) = 0 then raise exception 'autopilot_tick is not the version this migration knows'; end if;
    execute replace(v_tick, E'loop\n    v_bags := ', E'loop\n    perform private.autopilot_notices(a.user_id, p_now);\n    v_bags := ');
  end if;
  if position('agreed_to' in v_mine) = 0 then
    if position('''paused_until'', a.paused_until)' in v_mine) = 0 then raise exception 'my_autopilot is not the version this migration knows'; end if;
    execute replace(v_mine, '''paused_until'', a.paused_until)', '''paused_until'', a.paused_until, ''agreed_to'', a.agreed_to, ''agreed_at'', a.agreed_at, ''price_from'', a.price_from, ''price_next'', a.price_next)');
  end if;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.driver_dates(uuid)', 'private.papers_lack(uuid, date)', 'private.gate_lack(uuid, date)', 'private.stop_expired_driver()', 'private.stop_needs_papers()', 'private.payout_state(uuid)', 'private.papers_json(uuid)', 'private.health_quarter(uuid, date)', 'private.post_health(uuid)', 'private.own_files(text, text[], integer)',
    'private.keep_incident()', 'private.autopilot_slots(uuid)', 'private.autopilot_notices(uuid, timestamptz)', 'public.record_driver_papers(uuid, date, date, text)', 'public.my_papers()', 'public.papers_board()', 'public.can_add_driver_file(text)', 'public.my_health()', 'public.send_health_proof(date, text[])', 'public.benefits_board()',
    'public.review_health_proof(uuid, date, timestamptz, boolean, text)', 'public.save_health_premium(integer, integer, text)', 'public.report_incident(jsonb, text[], uuid)', 'public.my_incidents()', 'public.incident_board()', 'public.update_incident(uuid, text, text, text)', 'public.save_autopilot(uuid, timestamptz, integer, text, text, boolean)', 'public.stop_autopilot()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['record_driver_papers(uuid, date, date, text)', 'my_papers()', 'papers_board()', 'can_add_driver_file(text)', 'my_health()', 'send_health_proof(date, text[])', 'benefits_board()', 'review_health_proof(uuid, date, timestamptz, boolean, text)', 'save_health_premium(integer, integer, text)',
    'report_incident(jsonb, text[], uuid)', 'my_incidents()', 'incident_board()', 'update_incident(uuid, text, text, text)', 'save_autopilot(uuid, timestamptz, integer, text, text, boolean)', 'stop_autopilot()'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
