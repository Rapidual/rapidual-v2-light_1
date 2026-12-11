-- A repeated malformed-list page refreshes one open row.

begin;
select plan(3);

delete from private.backend_errors where source = 'laundry-3ds-allowlist';

select public.record_open_backend_error(
  'laundry-3ds-allowlist',
  'LAUNDRY_3DS_HOLDS_ALLOWLIST has a value that is not a user id',
  '{}'::jsonb
);
select public.record_open_backend_error(
  'laundry-3ds-allowlist',
  'LAUNDRY_3DS_HOLDS_ALLOWLIST has a value that is not a user id',
  '{}'::jsonb
);

select is(
  (select count(*)::int from private.backend_errors
    where source = 'laundry-3ds-allowlist' and acknowledged_at is null),
  1,
  'P35r-15 a repeated malformed list keeps one open row'
);
select is(
  (select context->>'count' from private.backend_errors
    where source = 'laundry-3ds-allowlist' and acknowledged_at is null),
  '2',
  'P35r-15 the second call refreshes the count'
);
select is(
  (select context ? 'last_seen' from private.backend_errors
    where source = 'laundry-3ds-allowlist' and acknowledged_at is null),
  true,
  'P35r-15 the second call refreshes last_seen'
);

select * from finish();
rollback;
