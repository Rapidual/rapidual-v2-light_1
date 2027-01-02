-- Undoes 0143. Estimates go. The nightly job measures those days again, or says it can't.
delete from public.route_day_distances where status = 'estimated';
alter table public.route_day_distances drop constraint if exists route_day_distances_status_check, drop constraint if exists route_day_distances_status_shape, drop constraint if exists route_day_distances_estimate_check;
alter table public.route_day_distances add constraint route_day_distances_status_check check (status in ('ok', 'partial', 'failed')),
  add constraint route_day_distances_status_shape check (
  (status = 'ok' and combined_m is not null and laundry_only_m is not null and retail_only_m is not null and error is null and stops_excluded = 0)
  or (status = 'partial' and combined_m is not null and laundry_only_m is not null and retail_only_m is not null and error is null and stops_excluded > 0)
  or (status = 'failed' and combined_m is null and laundry_only_m is null and retail_only_m is null and error is not null));
comment on column public.route_day_distances.status is
  'ok stores measured meters. failed stores an error and null meters, never 0.';

/* Theirs, and everyone's once enough households are in it. */
create or replace function public.impact_story()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_homes integer;
  v_need integer := greatest(5, coalesce((select (s.value ->> 'households')::integer from public.app_settings s where s.key = 'impact_card'), 5));
  v_all jsonb;
begin
  if auth.uid() is null or not private.switch_on('impact_card', auth.uid()) then return jsonb_build_object('on', false); end if;
  select count(distinct h.who) into v_homes from private.shared_trips() t cross join lateral unnest(t.homes) as h(who);
  if v_homes >= v_need then v_all := public.impact_metrics(null, null, null, null); end if;
  return jsonb_build_object('on', true, 'mine', public.impact_metrics(auth.uid(), null, null, null),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('day', q.day, 'stores', q.stores, 'state', case when q.state in ('failed', 'partial') then 'unmeasured' else q.state end,
        -- Their stops' share of what the day saved. The same split as the total above.
        'miles', case when q.saved_m is not null then round(q.saved_m::numeric * q.mine / q.stops / 1609.344, 2) end) order by q.day desc)
      from (select * from private.shared_trips(null, null, auth.uid()) t order by t.day desc limit 20) q), '[]'),
    'everyone', case when v_all is not null then jsonb_build_object('trips', v_all -> 'dual_days', 'waiting', v_all -> 'dual_days_pending_distance', 'miles', v_all -> 'miles_saved', 'co2_kg', v_all -> 'co2_kg', 'since', (select min(t.day) from private.shared_trips() t)) end,
    'needs', v_need);
end;
$$;
