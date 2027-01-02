-- 0143: When the map service doesn't answer, a shared trip's miles can be an estimate: straight lines between the stops, times 1.3.
--
-- * It has its own status, so nothing that counts measured miles can pick it up: not the customer's total, not Orange County's, not
--   a building's report, not the website. The card shows it only as an estimate, and the nightly job measures the day for real later.
-- * A straight line can't be saved as a measured day. The table refuses it.

alter table public.route_day_distances drop constraint if exists route_day_distances_status_check, drop constraint if exists route_day_distances_status_shape, drop constraint if exists route_day_distances_estimate_check;
alter table public.route_day_distances add constraint route_day_distances_status_check check (status in ('ok', 'partial', 'failed', 'estimated')),
  add constraint route_day_distances_status_shape check (
  (status = 'ok' and combined_m is not null and laundry_only_m is not null and retail_only_m is not null and error is null and stops_excluded = 0)
  or (status = 'partial' and combined_m is not null and laundry_only_m is not null and retail_only_m is not null and error is null and stops_excluded > 0)
  or (status = 'failed' and combined_m is null and laundry_only_m is null and retail_only_m is null and error is not null)
  or (status = 'estimated' and combined_m is not null and laundry_only_m is not null and retail_only_m is not null and error is not null and stops_excluded = 0)),
  add constraint route_day_distances_estimate_check check ((status = 'estimated') = (provider like 'straight_line%'));
comment on column public.route_day_distances.status is
  'ok is measured on real roads. estimated is straight lines times 1.3, because the map service did not answer: it is never counted as measured. failed stores an error and null meters, never 0.';

/* Theirs, and everyone's once enough households are in it. An estimate is its own number, named as one, and never in the totals. */
create or replace function public.impact_story()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_homes integer;
  v_need integer := greatest(5, coalesce((select (s.value ->> 'households')::integer from public.app_settings s where s.key = 'impact_card'), 5));
  v_all jsonb;
  v_guess record;
begin
  if auth.uid() is null or not private.switch_on('impact_card', auth.uid()) then return jsonb_build_object('on', false); end if;
  select count(distinct h.who) into v_homes from private.shared_trips() t cross join lateral unnest(t.homes) as h(who);
  if v_homes >= v_need then v_all := public.impact_metrics(null, null, null, null); end if;
  -- Their part of the days the map service didn't answer for. Kept apart from 'mine', which is only what was measured.
  select count(*)::integer as trips, round(sum((t.laundry_only_m + t.retail_only_m - t.combined_m)::numeric * t.mine / t.stops) / 1609.344, 2) as miles into v_guess
    from private.shared_trips(null, null, auth.uid()) t where t.state = 'estimated';
  return jsonb_build_object('on', true, 'mine', public.impact_metrics(auth.uid(), null, null, null),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('day', q.day, 'stores', q.stores, 'state', case when q.state in ('failed', 'partial') then 'unmeasured' else q.state end,
        -- Their stops' share of what the day saved. The same split as the total above.
        'miles', case when q.saved_m is not null then round(q.saved_m::numeric * q.mine / q.stops / 1609.344, 2)
          when q.state = 'estimated' then round((q.laundry_only_m + q.retail_only_m - q.combined_m)::numeric * q.mine / q.stops / 1609.344, 2) end) order by q.day desc)
      from (select * from private.shared_trips(null, null, auth.uid()) t order by t.day desc limit 20) q), '[]'),
    'everyone', case when v_all is not null then jsonb_build_object('trips', v_all -> 'dual_days', 'waiting', v_all -> 'dual_days_pending_distance', 'miles', v_all -> 'miles_saved', 'co2_kg', v_all -> 'co2_kg', 'since', (select min(t.day) from private.shared_trips() t)) end,
    'estimate', case when v_guess.trips > 0 then jsonb_build_object('trips', v_guess.trips, 'miles', v_guess.miles,
      'co2_kg', round(v_guess.miles * (select f.value from public.impact_factors f where f.key = 'co2_g_per_vehicle_mile' order by f.effective_from desc limit 1) / 1000, 2)) end,
    'needs', v_need);
end;
$$;
