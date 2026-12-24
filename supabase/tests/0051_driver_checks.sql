-- pgTAP for migration 0051. Local database only.

begin;
select no_plan();

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name || '-51@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', name), now(), now(), '', '', '', '', false, false
from (values ('a5100000-0000-4000-8000-000000000001', 'applicant'), ('a5100000-0000-4000-8000-000000000002', 'nosy'),
             ('a5100000-0000-4000-8000-000000000003', 'boss')) v(id, name);
update public.profiles set is_admin = true where id = 'a5100000-0000-4000-8000-000000000003';

create function public.test_as(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a5100000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a5100000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated')::text, true);
end $$;
create function public.test_nobody() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claims', '', true);
end $$;
-- What the server knows about the applicant's check.
create function public.test_check() returns text language sql as $$
  select background_check from public.driver_applications where user_id = 'a5100000-0000-4000-8000-000000000001' $$;
create function public.test_set(p_status text, p_at text, p_report text default null, p_made text default null) returns boolean language sql as $$
  select public.set_driver_check_status('a5100000-0000-4000-8000-000000000001', p_status, p_at::timestamptz, p_report, p_made::timestamptz) $$;
create function public.test_claim(p_provider text default 'checkr') returns jsonb language sql as $$
  select public.claim_driver_check('a5100000-0000-4000-8000-000000000001', 'a5100000-0000-4000-8000-000000000003', p_provider) $$;

-- A complete application, sent.
insert into public.driver_applications (user_id, status, legal_name, phone, vehicle_type, vehicle_make, vehicle_model, vehicle_year, vehicle_color, vehicle_plate, license_expires, insurance_expires, submitted_at)
values ('a5100000-0000-4000-8000-000000000001', 'submitted', 'Ana Applicant', '9495550100', 'suv', 'Honda', 'CR-V', 2021, 'Blue', '8ABC123',
  private.pacific_today() + 400, private.pacific_today() + 200, now());
insert into storage.objects (bucket_id, name) select 'driver-documents', 'a5100000-0000-4000-8000-000000000001/' || k || '.jpg'
from unnest(array['profile_photo', 'license_front', 'license_back', 'insurance', 'registration', 'new-1', 'new-2']) k;
insert into public.driver_documents (user_id, kind, storage_path) select 'a5100000-0000-4000-8000-000000000001', k, 'a5100000-0000-4000-8000-000000000001/' || k || '.jpg'
from unnest(array['profile_photo', 'license_front', 'license_back', 'insurance', 'registration']) k;

-- ── No result, no approval ─────────────────────────────────
select hasnt_function('public', 'review_driver_application', array['uuid', 'text', 'text', 'boolean'], 'the hand-made check is gone');
select public.test_as(3);
set local role authenticated;
select is(public.driver_checks_mode(), 'off', 'checks start off');
select throws_ok($$ select public.review_driver_application('a5100000-0000-4000-8000-000000000001', 'approved') $$, 'Background checks are off, so nobody can be approved yet', 'and off means nobody is approved');
select throws_ok($$ select public.test_claim() $$, '42501', null, 'an admin can''t claim a check from the app');
select throws_ok($$ select public.test_set('clear', '2027-01-05 10:00Z', 'report0001', '2027-01-05 09:00Z') $$, '42501', null, 'or write a result');
select throws_ok($$ update public.driver_applications set background_check = 'clear' $$, '42501', null, 'by any route');
reset role;
select public.test_nobody();
select throws_ok($$ select public.test_claim() $$, 'Background checks are off', 'nothing starts while off');
update public.app_settings set value = '"live"' where key = 'driver_background_checks';
select throws_ok($$ select public.test_claim('checkr-test') $$, 'The provider key does not match the setting', 'a test key can''t be used live');
select throws_ok($$ select public.claim_driver_check('a5100000-0000-4000-8000-000000000001', 'a5100000-0000-4000-8000-000000000002', 'checkr') $$, '42501', null, 'only an admin starts one');

-- ── Starting ───────────────────────────────────────────────
select is(public.test_claim() ->> 'candidate_id', null, 'the first start has no candidate yet');
select throws_ok($$ select public.test_claim() $$, 'This check is already starting', 'a double tap is one check');
select public.save_driver_check('a5100000-0000-4000-8000-000000000001', 'candidate01');
update private.driver_checks set claimed_at = now() - interval '3 minutes';
select is(public.test_claim() ->> 'candidate_id', 'candidate01', 'a retry carries on with the same candidate');
select public.save_driver_check('a5100000-0000-4000-8000-000000000001', 'candidate01', 'invitation1');
select is(public.test_check(), 'invited', 'the applicant has a link');
select is((select body from public.push_dispatches where user_id = 'a5100000-0000-4000-8000-000000000001'), 'Finish your background check with Checkr. It takes about 5 minutes.', 'and is told');
select throws_ok($$ select public.test_claim() $$, 'This check has already started', 'it can''t start twice');
select is(public.find_driver_check('checkr', 'candidate01') ->> 'legal_name', 'Ana Applicant', 'a result finds its person');
select is(public.find_driver_check('checkr-test', 'candidate01'), null, 'but not a test result');

-- ── Results, in any order ──────────────────────────────────
select is(public.test_set('pending', '2027-01-05 10:00Z', 'report0001', '2027-01-05 09:00Z'), true, 'Checkr is working on it');
select is(public.test_set('review', '2027-01-05 11:00Z', 'report0001', '2027-01-05 09:00Z'), true, 'something to look at');
select is(public.test_set('pending', '2027-01-05 10:30Z', 'report0001', '2027-01-05 09:00Z'), false, 'an older answer that arrives late changes nothing');
select is(public.test_set('canceled', '2027-01-05 11:30Z'), false, 'neither does the used invitation expiring');
select is(public.test_check(), 'review', 'so it stays in review');
select is((select count(*)::int from public.notifications where user_id = 'a5100000-0000-4000-8000-000000000003' and title = 'A background check is back'), 1, 'the admin is told once');
select ok((select bool_and(body !~* 'review|record|consider|clear') from public.notifications where user_id = 'a5100000-0000-4000-8000-000000000003'), 'and the notification never says what came back');
select public.test_as(3);
set local role authenticated;
select throws_ok($$ select public.review_driver_application('a5100000-0000-4000-8000-000000000001', 'approved') $$, 'The background check has to come back clear first', 'review is not clear');
select throws_ok($$ select public.review_driver_application('a5100000-0000-4000-8000-000000000001', 'declined', 'no') $$, 'Finish this one in Checkr first. It sends the notices the law requires.', 'and can''t be declined around Checkr');
reset role;
select public.test_nobody();
select is(public.test_set('clear', '2027-01-05 12:00Z', 'report0001', '2027-01-05 09:00Z'), true, 'a person cleared it on Checkr');
select is(public.test_set('pending', '2027-01-05 13:00Z', 'report0000', '2027-01-04 09:00Z'), false, 'an older report changes nothing');
select throws_ok($$ select public.test_set('fine', '2027-01-05 14:00Z', 'report0001', '2027-01-05 09:00Z') $$, '23514', null, 'an unknown status is refused');

-- A new name needs a new answer.
update public.driver_applications set legal_name = 'Ben Other' where user_id = 'a5100000-0000-4000-8000-000000000001';
select is(public.test_check(), 'name_mismatch', 'changing the name undoes clear');
update public.driver_applications set legal_name = 'Ana Applicant' where user_id = 'a5100000-0000-4000-8000-000000000001';
select is(public.test_check(), 'name_mismatch', 'and changing it back waits for Checkr');
select is(public.test_set('clear', '2027-01-05 14:00Z', 'report0001', '2027-01-05 09:00Z'), true, 'which clears it again');

-- A test result never approves a real driver.
update public.driver_applications set background_provider = 'checkr-test' where user_id = 'a5100000-0000-4000-8000-000000000001';
select public.test_as(3);
set local role authenticated;
select throws_ok($$ select public.review_driver_application('a5100000-0000-4000-8000-000000000001', 'approved') $$, 'The background check has to come back clear first', 'a test result doesn''t count live');
reset role;
select public.test_nobody();
update public.driver_applications set background_provider = 'checkr', insurance_expires = private.pacific_today() where user_id = 'a5100000-0000-4000-8000-000000000001';
select public.test_as(3);
set local role authenticated;
select throws_ok($$ select public.review_driver_application('a5100000-0000-4000-8000-000000000001', 'approved') $$, 'Something on this application is missing or has expired', 'an expired document blocks approval');
reset role;
select public.test_nobody();
update public.driver_applications set insurance_expires = private.pacific_today() + 200 where user_id = 'a5100000-0000-4000-8000-000000000001';

-- ── Photos ─────────────────────────────────────────────────
select public.test_as(1);
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'driver-documents'), 0, 'an applicant can''t open the photos, even their own');
select is((select count(*)::int from public.driver_documents), 5, 'but the app can still tell them what they added');
reset role;
select public.test_as(2);
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'driver-documents'), 0, 'nor can another customer');
reset role;
select public.test_as(3);
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'driver-documents' and name like 'a5100000-%'), 7, 'an admin can');

-- ── Approved ───────────────────────────────────────────────
select is((public.review_driver_application('a5100000-0000-4000-8000-000000000001', 'approved')).status, 'approved', 'clear, live, and current: approved');
reset role;
select is((select is_driver from public.profiles where id = 'a5100000-0000-4000-8000-000000000001'), true, 'and a driver');
select public.test_nobody();

-- ── Reminders ──────────────────────────────────────────────
-- Only this test's driver, on a database that already has some.
update public.driver_applications set status = 'draft' where user_id <> 'a5100000-0000-4000-8000-000000000001';
select is(public.remind_driver_documents(), 0, 'nothing ends within 30 days');
update public.driver_applications set insurance_expires = private.pacific_today() + 30 where user_id = 'a5100000-0000-4000-8000-000000000001';
select is(public.remind_driver_documents(), 1, '30 days out, one reminder');
select is(public.remind_driver_documents(), 0, 'and only one');
select ok(exists (select 1 from public.notifications where title = 'Your insurance ends in 30 days' and url = '/become-a-driver'), 'it says which one and when');

-- ── A new one ──────────────────────────────────────────────
select public.test_as(1);
set local role authenticated;
select throws_ok($$ select public.send_driver_renewal('insurance', private.pacific_today(), array['x']) $$, '42501', null, 'the private helpers stay private');
select throws_ok($$ select public.send_driver_renewal('insurance', current_date - 3, array['a5100000-0000-4000-8000-000000000001/new-1.jpg']) $$, 'That date has passed', 'an old date is refused');
select throws_ok($$ select public.send_driver_renewal('license', current_date + 900, array['a5100000-0000-4000-8000-000000000001/new-1.jpg']) $$, 'A photo is missing', 'a license needs both sides');
select throws_ok($$ select public.send_driver_renewal('insurance', current_date + 900, array['a5100000-0000-4000-8000-000000000002/new-1.jpg']) $$, 'A photo is missing', 'and your own photo');
select is((public.send_driver_renewal('insurance', current_date + 900, array['a5100000-0000-4000-8000-000000000001/new-1.jpg'])).status, 'submitted', 'a new insurance card is sent');
select throws_ok($$ select public.review_driver_renewal('a5100000-0000-4000-8000-000000000001', 'insurance', now(), true) $$, '42501', null, 'a driver can''t approve it');
reset role;
select public.test_nobody();
update public.driver_applications set insurance_expires = private.pacific_today() + 5 where user_id = 'a5100000-0000-4000-8000-000000000001';
select is(public.remind_driver_documents(), 0, 'no reminder while it waits');
select public.test_as(3);
set local role authenticated;
select throws_ok($$ select public.review_driver_renewal('a5100000-0000-4000-8000-000000000001', 'insurance', now() - interval '1 hour', true) $$, 'The driver sent a newer one. Refresh to see it.', 'an answer is about the one the admin saw');
select throws_ok($$ select public.review_driver_renewal('a5100000-0000-4000-8000-000000000001', 'insurance', (select sent_at from public.driver_renewals), false) $$, 'Tell them why', 'sending it back needs a reason');
select is((public.review_driver_renewal('a5100000-0000-4000-8000-000000000001', 'insurance', (select sent_at from public.driver_renewals), true)).status, 'approved', 'approved');
reset role;
select is((select a.insurance_expires - current_date from public.driver_applications a where a.user_id = 'a5100000-0000-4000-8000-000000000001'), 900, 'the new date counts');
select is((select storage_path from public.driver_documents where user_id = 'a5100000-0000-4000-8000-000000000001' and kind = 'insurance'), 'a5100000-0000-4000-8000-000000000001/new-1.jpg', 'with the new photo');

-- ── Going online ───────────────────────────────────────────
select public.test_nobody();
update public.driver_applications set license_expires = private.pacific_today() where user_id = 'a5100000-0000-4000-8000-000000000001';
select is(public.remind_driver_documents(), 1, 'a reminder on the last day');
select public.test_as(1);
set local role authenticated;
select lives_ok($$ select public.go_online() $$, 'a license is good through its last day');
select public.go_offline();
reset role;
select public.test_nobody();
update public.driver_applications set license_expires = private.pacific_today() - 1 where user_id = 'a5100000-0000-4000-8000-000000000001';
select is(public.remind_driver_documents(), 1, 'and one the day after');
select public.test_as(1);
set local role authenticated;
select throws_ok($$ select public.go_online() $$, 'Your license has ended. Send the new one from Account to go online.', 'then they can''t go online');
reset role;
select public.test_nobody();
insert into public.driver_shifts (driver_id) values ('a5100000-0000-4000-8000-000000000002');
select ok(true, 'a driver from before applications is not stopped');

\ir 0051_rollback_body.sqlinc
select hasnt_table('public', 'driver_renewals', 'rollback removes it');
select has_function('public', 'review_driver_application', array['uuid', 'text', 'text', 'boolean'], 'and brings the old review back');
\ir 0051_apply_body.sqlinc
select has_table('public', 'driver_renewals', 'and it applies again');

select * from finish();
rollback;
