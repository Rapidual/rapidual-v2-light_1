-- Rollback for supabase/migrations/0036_migration_checksums.sql
-- Run by hand. Do not put this file in supabase/migrations.

drop table if exists private.migration_checksums;
