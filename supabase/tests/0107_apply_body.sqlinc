-- Launch security runs as 0104, before 0105 and 0106. Those migrations create
-- private tables after 0104, so 0104 cannot turn row security on for them.
-- This file turns it on once those tables exist. It does not edit 0101, 0105, or 0106.
--
-- Rollback: supabase/rollbacks/0107_launch_security_rls.sql

alter table if exists private.payment_lifecycle_events enable row level security;
alter table if exists private.job_charge_refunds enable row level security;
alter table if exists private.payment_guard_attempts enable row level security;
alter table if exists private.stale_hold_claims enable row level security;
