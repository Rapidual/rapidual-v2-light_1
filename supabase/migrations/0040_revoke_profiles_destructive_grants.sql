-- B-277. 0037 revoked INSERT and UPDATE. anon and authenticated still held
-- DELETE, TRUNCATE, REFERENCES, and TRIGGER, granted when profiles was
-- created by ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES
-- TO anon, authenticated, service_role. The "own profile" policy is FOR ALL,
-- so those privileges let a member delete their own row.
--
-- No app or edge function deletes public.profiles as authenticated. The only
-- client write is onboarding's update of full_name and phone. delete-account
-- calls begin_account_deletion and auth.admin.deleteUser with the service
-- role; the auth delete cascades to the profile as the table owner.
-- service_role keeps these privileges. 0038 and 0039 are reserved for
-- Routing. No open head uses 0040.

revoke delete, truncate, references, trigger on table public.profiles
  from public, anon, authenticated;
