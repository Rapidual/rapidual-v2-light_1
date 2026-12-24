-- pgTAP for migration 0050. Local database only.

begin;
select no_plan();
-- 0051 replaces the hand-made background check. This file tests 0050 as it was.
\ir 0051_rollback_body.sqlinc

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name || '@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', name), now(), now(), '', '', '', '', false, false
from (values ('a5000000-0000-4000-8000-000000000001', 'applicant'), ('a5000000-0000-4000-8000-000000000002', 'nosy'),
             ('a5000000-0000-4000-8000-000000000003', 'boss')) v(id, name);
update public.profiles set is_admin = true where id = 'a5000000-0000-4000-8000-000000000003';

create function public.test_as(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a5000000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a5000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated')::text, true);
end $$;
create function public.test_photo(p_name text) returns void language sql as $$
  insert into storage.objects (bucket_id, name) values ('driver-documents', p_name) $$;

-- ── Closed until switched on ───────────────────────────────
select public.test_as(1);
set local role authenticated;
select is(public.driver_applications_open(), false, 'applications start closed');
select throws_ok($$ select public.save_driver_application('Ana Applicant') $$, 'We are not taking driver applications yet', 'so nobody can start one');
reset role;
update public.app_settings set value = 'true' where key = 'driver_applications_open';

-- ── Applying ───────────────────────────────────────────────
set local role authenticated;
select throws_ok($$ select public.test_photo('a5000000-0000-4000-8000-000000000001/license_front.jpg') $$, '42501', null, 'no photos before there is an application');
select is((public.save_driver_application('  Ana Applicant ', '(949) 555-0100')).phone, '9495550100', 'a phone number is stored as digits');
select is((public.save_driver_application(p_vehicle_type => 'suv', p_vehicle_make => 'Honda', p_vehicle_model => 'CR-V', p_vehicle_year => 2021, p_vehicle_color => 'Blue', p_vehicle_plate => '8abc-123')).legal_name,
  'Ana Applicant', 'a later step keeps the earlier one');
select is((select vehicle_plate from public.driver_applications), '8ABC123', 'a plate is stored one way');
select throws_ok($$ select public.save_driver_application(p_phone => '555') $$, '23514', null, 'a bad phone number is refused');
select throws_ok($$ select public.save_driver_application(p_vehicle_type => 'bicycle') $$, '23514', null, 'and a vehicle we don''t take');
select throws_ok($$ select public.submit_driver_application() $$, 'Some answers are missing', 'half an application can''t be sent');
select is(public.driver_application_missing('a5000000-0000-4000-8000-000000000001'),
  array['license_expires', 'insurance_expires', 'profile_photo', 'license_front', 'license_back', 'insurance', 'registration'], 'and the app is told what is left, in order');
select public.save_driver_application(p_license_expires => current_date, p_insurance_expires => current_date + 90);
select is((public.driver_application_missing('a5000000-0000-4000-8000-000000000001'))[1], 'license_expires', 'a license that ends today doesn''t count');
select public.save_driver_application(p_license_expires => current_date + 400);

select throws_ok($$ select public.test_photo('a5000000-0000-4000-8000-000000000002/license_front.jpg') $$, '42501', null, 'photos go in your own folder only');
select throws_ok($$ select public.add_driver_document('insurance', 'a5000000-0000-4000-8000-000000000001/nothing.jpg') $$, 'That photo was not uploaded', 'a photo has to exist');
select throws_ok($$ select public.add_driver_document('insurance', 'a5000000-0000-4000-8000-000000000002/x.jpg') $$, 'That photo was not uploaded', 'and be yours');
select public.test_photo('a5000000-0000-4000-8000-000000000001/' || k || '.jpg'),
       public.add_driver_document(k, 'a5000000-0000-4000-8000-000000000001/' || k || '.jpg')
from unnest(array['profile_photo', 'license_front', 'license_back', 'insurance', 'registration']) k;
select is((public.submit_driver_application()).status, 'submitted', 'a complete one is sent');
select lives_ok($$ select public.submit_driver_application() $$, 'a double tap is one application');
select throws_ok($$ select public.save_driver_application('Someone Else') $$, 'This application has already been sent', 'it can''t change while it waits');
select throws_ok($$ select public.test_photo('a5000000-0000-4000-8000-000000000001/late.jpg') $$, '42501', null, 'and neither can its photos');

-- ── What an applicant can't do ─────────────────────────────
select throws_ok($$ update public.driver_applications set status = 'approved' $$, '42501', null, 'approve themselves by writing the row');
select throws_ok($$ select public.review_driver_application('a5000000-0000-4000-8000-000000000001', 'approved', null, true) $$, '42501', null, 'or by calling review');
select throws_ok($$ update public.profiles set is_driver = true where id = 'a5000000-0000-4000-8000-000000000001' $$, '42501', null, 'or by giving themselves the job');
select is((select count(*)::int from public.driver_application_events), 0, 'or read the review history');
reset role;
select public.test_as(2);
set local role authenticated;
select is((select count(*)::int from public.driver_applications) + (select count(*)::int from public.driver_documents)
  + (select count(*)::int from storage.objects where bucket_id = 'driver-documents'), 0, 'another customer sees none of it');
select is(public.driver_application_missing('a5000000-0000-4000-8000-000000000001'), '{}'::text[], 'not even what is missing');

-- ── The admin ──────────────────────────────────────────────
reset role;
select public.test_as(3);
set local role authenticated;
select is((select count(*)::int from public.driver_documents), 5, 'an admin sees the photos');
select throws_ok($$ select public.review_driver_application('a5000000-0000-4000-8000-000000000001', 'needs_changes') $$, 'Tell them why', 'sending it back needs a reason');
select throws_ok($$ select public.review_driver_application('a5000000-0000-4000-8000-000000000001', 'approved') $$, 'Confirm the background check first', 'approving needs a background check');
select is((public.review_driver_application('a5000000-0000-4000-8000-000000000001', 'needs_changes', 'The insurance photo is blurry')).status, 'needs_changes', 'it goes back with a note');
reset role;
select is((select body from public.push_dispatches where user_id = 'a5000000-0000-4000-8000-000000000001'), 'The insurance photo is blurry', 'and a push is queued');
select is((select title from public.notifications where user_id = 'a5000000-0000-4000-8000-000000000001'), 'Your driver application needs a change', 'and their inbox says so');
select public.test_as(1);
set local role authenticated;
select lives_ok($$ select public.test_photo('a5000000-0000-4000-8000-000000000001/insurance-2.jpg'),
  public.add_driver_document('insurance', 'a5000000-0000-4000-8000-000000000001/insurance-2.jpg') $$, 'they can fix it');
select is((public.submit_driver_application()).review_note, null, 'and send it again');
reset role;
select public.test_as(3);
set local role authenticated;
select is((public.review_driver_application('a5000000-0000-4000-8000-000000000001', 'approved', null, true)).background_provider, 'manual', 'approved, and it records that the check was done by hand');
select lives_ok($$ select public.review_driver_application('a5000000-0000-4000-8000-000000000001', 'approved', null, true) $$, 'approving twice is one approval');
select throws_ok($$ select public.review_driver_application('a5000000-0000-4000-8000-000000000001', 'declined', 'changed my mind') $$, 'This application has already been decided', 'a decision stands');
select results_eq($$ select event collate "default" from public.driver_application_events order by id $$,
  $$ values ('submitted'), ('needs_changes'), ('submitted'), ('approved') $$, 'every step is on the record once');
select throws_ok($$ delete from public.driver_application_events $$, '42501', null, 'which nobody can edit');
reset role;
select is((select is_driver from public.profiles where id = 'a5000000-0000-4000-8000-000000000001'), true, 'the account is a driver');

-- A driver who was stopped can't use the old approval to come back.
select set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claims', '', true);
update public.profiles set is_driver = false where id = 'a5000000-0000-4000-8000-000000000001';
select public.test_as(1);
set local role authenticated;
select throws_ok($$ update public.profiles set is_driver = true where id = 'a5000000-0000-4000-8000-000000000001' $$, '42501', null, 'an old approval can''t be used again');
reset role;

-- An admin can't approve themselves.
insert into public.driver_applications (user_id, status) values ('a5000000-0000-4000-8000-000000000003', 'submitted');
select public.test_as(3);
set local role authenticated;
select throws_ok($$ select public.review_driver_application('a5000000-0000-4000-8000-000000000003', 'approved', null, true) $$, 'Someone else has to review your application', 'an admin can''t approve themselves');
select throws_ok($$ update public.profiles set is_driver = true where id = 'a5000000-0000-4000-8000-000000000003' $$, '42501', null, 'or change a job directly');
reset role;
delete from auth.users where id = 'a5000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.driver_applications where user_id = 'a5000000-0000-4000-8000-000000000001')
  + (select count(*)::int from public.driver_application_events where user_id = 'a5000000-0000-4000-8000-000000000001'), 0, 'deleting the account deletes the application');

\ir 0050_rollback_body.sqlinc
select hasnt_table('public', 'driver_applications', 'rollback removes it');
\ir 0050_apply_body.sqlinc
select has_table('public', 'driver_applications', 'and it applies again');

select * from finish();
rollback;
