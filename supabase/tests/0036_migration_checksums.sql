-- pgTAP for the migration checksum ledger. Local database only.

begin;
select plan(12);

select has_table('private', 'migration_checksums', 'checksum ledger exists');

select ok(
  (select c.relrowsecurity
   from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'private' and c.relname = 'migration_checksums'),
  'checksum ledger enables row level security'
);

select is(
  (select count(*)::int from pg_policies
   where schemaname = 'private' and tablename = 'migration_checksums'),
  0,
  'checksum ledger has no client policies'
);

select ok(
  not has_table_privilege('anon', 'private.migration_checksums', 'select'),
  'anon cannot read checksums'
);
select ok(
  not has_table_privilege('anon', 'private.migration_checksums', 'insert'),
  'anon cannot insert checksums'
);
select ok(
  not has_table_privilege('authenticated', 'private.migration_checksums', 'select'),
  'authenticated cannot read checksums'
);
select ok(
  not has_table_privilege('authenticated', 'private.migration_checksums', 'insert'),
  'authenticated cannot insert checksums'
);
select ok(
  not has_table_privilege('authenticated', 'private.migration_checksums', 'update'),
  'authenticated cannot update checksums'
);
select ok(
  not has_table_privilege('authenticated', 'private.migration_checksums', 'delete'),
  'authenticated cannot delete checksums'
);

select ok(
  has_table_privilege('service_role', 'private.migration_checksums', 'select'),
  'service_role can read checksums'
);
select ok(
  has_table_privilege('service_role', 'private.migration_checksums', 'insert'),
  'service_role can insert checksums'
);
select has_column('private', 'migration_checksums', 'sha256', 'sha256 is stored on our table');

select * from finish();
rollback;
