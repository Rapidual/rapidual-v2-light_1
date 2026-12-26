-- Undoes 0107. The payment tables go back to row security off, which is how
-- 0105 and 0106 created them. They stay revoked from anon and signed-in roles.

alter table if exists private.payment_lifecycle_events disable row level security;
alter table if exists private.job_charge_refunds disable row level security;
alter table if exists private.payment_guard_attempts disable row level security;
alter table if exists private.stale_hold_claims disable row level security;
