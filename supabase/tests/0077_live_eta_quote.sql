-- pgTAP for migration 0077. Local database only.

begin;
select plan(16);

select is(public.routing_quote_enabled(), false, 'the quote switch stays off');
select is(
  (select count(*)::int from public.service_area_zips where active),
  21,
  'coverage is the 21 pilot ZIPs'
);
select is(
  (public.quote_pickup_coverage('92612', '2027-01-05 12:00-08') ->> 'inPilotArea'),
  'true',
  'a pilot ZIP is in the area'
);
select is(
  (public.quote_pickup_coverage('90001', '2027-01-05 12:00-08') ->> 'inPilotArea'),
  'false',
  'a ZIP outside the pilot is not covered'
);
select is(
  (public.quote_pickup_coverage('92612', '2027-01-05 12:00-08') -> 'onDemand' ->> 'reason'),
  'open',
  'a weekday noon is inside on-demand hours'
);
select is(
  (public.quote_pickup_coverage('92612', '2027-01-05 07:59-08') -> 'onDemand' ->> 'reason'),
  'open',
  'before 8 AM on-demand is open'
);
select is(
  (public.quote_pickup_coverage('92612', '2027-01-05 20:00-08') -> 'onDemand' ->> 'reason'),
  'open',
  '8 PM is still open'
);
select is(
  (public.quote_pickup_coverage('92612', '2026-12-25 12:00-08') ->> 'closedFor'),
  'Christmas Day',
  'Christmas Day is closed'
);
select is(
  (public.quote_pickup_coverage('92612', '2027-01-01 12:00-08') ->> 'closedFor'),
  'New Year''s Day',
  'New Year''s Day is closed'
);
select is(
  (public.quote_pickup_coverage('92612', '2027-01-05 12:00-08') -> 'scheduled' ->> 'start'),
  '00:00',
  'scheduled hours start at midnight'
);
select is(
  (public.quote_pickup_coverage('92612', '2027-01-05 12:00-08') -> 'scheduled' ->> 'end'),
  '24:00',
  'scheduled hours end at midnight'
);
select ok(
  jsonb_array_length(public.quote_pickup_coverage('92612', '2027-01-05 12:00-08') -> 'scheduled' -> 'windows') > 0,
  'scheduled windows are returned for a pilot ZIP'
);
select is(
  (public.quote_pickup_coverage('92612', '2026-12-25 12:00-08') -> 'onDemand' ->> 'reason'),
  'closed_date',
  'a closed date is named as the on-demand reason'
);

\ir 0077_rollback_body.sqlinc
select hasnt_function('public', 'quote_pickup_coverage', array['text', 'timestamptz'], 'rolls back');
\ir 0077_apply_body.sqlinc
select has_function('public', 'quote_pickup_coverage', array['text', 'timestamptz'], 'and applies again');
select is(public.routing_quote_enabled(), false, 'the quote switch stays off after a second apply');

select * from finish();
rollback;
