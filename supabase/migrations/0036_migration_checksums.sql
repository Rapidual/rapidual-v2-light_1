-- Ledger for migration bytes from 0013 on.
--
-- 0032 is #36. 0033 is retired (#45 needed no 0033). 0034 is #53.
-- 0035 is #55 and is not retired. This file is 0036. 0037 is B-251.
-- 0038 and 0039 are reserved for Routing.
-- supabase_migrations.schema_migrations is not altered. The sha256 of the
-- raw file lives here. The applier still writes version, name, and the
-- CLI statement split into schema_migrations when those columns exist.
-- Versions before 0013 are left as they are.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.migration_checksums (
  version text primary key,
  name text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz not null default now(),
  applied_by text not null default current_user
);

alter table private.migration_checksums enable row level security;
revoke all on table private.migration_checksums from public, anon, authenticated;
grant select, insert, update, delete on table private.migration_checksums to service_role;

comment on table private.migration_checksums is
  'sha256 of the raw migration file for versions from 0013 on. service_role only. The hash is not a column of supabase_migrations.schema_migrations.';
