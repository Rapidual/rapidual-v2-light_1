-- B-277 behavior checks for 0040. MAINTAIN stays granted until a later migration (B-298).
-- Those assertions are TODO. The file runs in one transaction and rolls back.

begin;
select plan(75);

-- users: 1 member, 2 other member, 3 pending deletion, 4 service-role delete target, 5 delete-account flow
insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,email_change,email_change_token_new,recovery_token,is_sso_user,is_anonymous)
select '00000000-0000-0000-0000-000000000000', ('a6200000-0000-4000-8000-00000000000'||n)::uuid,'authenticated','authenticated','qa62-'||n||'@rapidual.test','x',now(),'{}',('{"full_name":"U'||n||'","is_admin":true}')::jsonb,now(),now(),'','','','',false,false
from generate_series(1,5) n;

-- A. privilege matrix (table and every column)
select is(has_table_privilege(r,'public.profiles',p), e, r||' '||p||' on profiles = '||e::text)
from (values ('anon','DELETE',false),('anon','TRUNCATE',false),('anon','REFERENCES',false),('anon','TRIGGER',false),('anon','SELECT',true),
             ('authenticated','DELETE',false),('authenticated','TRUNCATE',false),('authenticated','REFERENCES',false),('authenticated','TRIGGER',false),('authenticated','SELECT',true),
             ('service_role','DELETE',true),('service_role','TRUNCATE',true),('service_role','REFERENCES',true),('service_role','TRIGGER',true),('service_role','SELECT',true),('service_role','INSERT',true),('service_role','UPDATE',true)) v(r,p,e);
select is((select count(*)::int from pg_attribute a, unnest(array['anon','authenticated']) r where a.attrelid='public.profiles'::regclass and a.attnum>0 and not a.attisdropped and has_column_privilege(r,'public.profiles',a.attname,'REFERENCES')), 0, 'no column-level REFERENCES for anon or authenticated');
select is((select count(*)::int from pg_class c, unnest(array['anon','authenticated']) r where c.oid='public.profiles'::regclass and has_table_privilege(r,c.oid,'DELETE') ), 0, 'neither client role has DELETE');
select is(has_table_privilege('public','public.profiles','DELETE') or has_table_privilege('public','public.profiles','TRUNCATE'), false, 'PUBLIC has no DELETE or TRUNCATE');
select todo_start('B-298 deferred');
select is(has_table_privilege('authenticated','public.profiles','MAINTAIN'), false, 'FINDING: authenticated has no MAINTAIN (PG17 LOCK TABLE/VACUUM/REINDEX)');
select todo_end();

-- B. authenticated member
select set_config('request.jwt.claim.sub','a6200000-0000-4000-8000-000000000001',true), set_config('request.jwt.claim.role','authenticated',true), set_config('request.jwt.claims','{"sub":"a6200000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;
select throws_ok($$delete from public.profiles where id='a6200000-0000-4000-8000-000000000001'$$,'42501',null,'B1 delete own row');
select throws_ok($$delete from public.profiles where id='a6200000-0000-4000-8000-000000000002'$$,'42501',null,'B2 delete another member row');
select throws_ok($$delete from public.profiles where false$$,'42501',null,'B3 delete that matches nothing still refused');
select throws_ok($$delete from public.profiles$$,'42501',null,'B4 delete all');
select throws_ok($$delete from only public.profiles where id=auth.uid()$$,'42501',null,'B5 delete only, auth.uid()');
select throws_ok($$delete from public.profiles where id=auth.uid() returning id$$,'42501',null,'B6 delete returning');
select throws_ok($$with d as (delete from public.profiles where id=auth.uid() returning id) select * from d$$,'42501',null,'B7 data-modifying CTE delete');
select throws_ok($$delete from public.profiles p using public.profiles q where p.id=q.id and q.id=auth.uid()$$,'42501',null,'B8 delete using');
select throws_ok($$merge into public.profiles t using (select auth.uid() as id) s on t.id=s.id when matched then delete$$,'42501',null,'B9 MERGE ... WHEN MATCHED THEN DELETE');
select throws_ok($$truncate public.profiles$$,'42501',null,'B10 truncate');
select throws_ok($$truncate only public.profiles$$,'42501',null,'B11 truncate only');
select throws_ok($$truncate table public.profiles restart identity cascade$$,'42501',null,'B12 truncate restart identity cascade');
select lives_ok($$update public.profiles set full_name='Ada U1', phone='+15551230001' where id=auth.uid()$$,'B14 onboarding update full_name and phone');
select lives_ok($$update public.profiles set full_name=null, phone=null where id=auth.uid()$$,'B15 onboarding update to null');
select lives_ok($$update public.profiles set full_name='Ada U1' where id=auth.uid()$$,'B16 onboarding update again');
select is((select full_name from public.profiles where id=auth.uid()),'Ada U1','B17 own row readable and updated');
select is((select count(*)::int from public.profiles),1,'B18 member sees only the own row (RLS select)');
select throws_ok($$update public.profiles set is_admin=true where id=auth.uid()$$,'42501',null,'B19 still cannot self-promote (0037 intact)');
select throws_ok($$update public.profiles set deletion_pending_at=null where id=auth.uid()$$,'42501',null,'B20 still cannot clear deletion_pending_at');
select throws_ok($$insert into public.profiles(id,full_name) values (auth.uid(),'x')$$,'42501',null,'B21 still cannot insert');
select todo_start('B-298 deferred');
select throws_ok($$lock table public.profiles in access exclusive mode$$,'42501',null,'B22 FINDING-CHECK: LOCK TABLE ACCESS EXCLUSIVE (needs MAINTAIN on PG17)');
select todo_end();
reset role;
select is((select count(*)::int from public.profiles where id::text like 'a6200000%'),5,'B24 all 5 rows still present after every attempt');

-- C. anon
select set_config('request.jwt.claim.sub','',true), set_config('request.jwt.claim.role','anon',true), set_config('request.jwt.claims','{"role":"anon"}',true);
set local role anon;
select throws_ok($$delete from public.profiles where id='a6200000-0000-4000-8000-000000000001'$$,'42501',null,'C1 anon delete');
select throws_ok($$delete from public.profiles where false$$,'42501',null,'C2 anon delete matching nothing');
select throws_ok($$truncate public.profiles$$,'42501',null,'C3 anon truncate');
select throws_ok($$truncate public.profiles cascade$$,'42501',null,'C4 anon truncate cascade');
select throws_ok($$merge into public.profiles t using (select 1) s on true when matched then delete$$,'42501',null,'C5 anon MERGE delete');
select throws_ok($$update public.profiles set full_name='x'$$,'42501',null,'C6 anon cannot update');
select todo_start('B-298 deferred');
select throws_ok($$lock table public.profiles in access exclusive mode$$,'42501',null,'C7 FINDING-CHECK: anon LOCK TABLE');
select todo_end();
select is((select count(*)::int from public.profiles),0,'C8 anon sees no rows (RLS)');
reset role;

-- D. service_role
select set_config('request.jwt.claim.sub','',true), set_config('request.jwt.claim.role','service_role',true), set_config('request.jwt.claims','{"role":"service_role"}',true);
set local role service_role;
select lives_ok($$delete from public.profiles where id='a6200000-0000-4000-8000-000000000004'$$,'D1 service_role delete one row');
select lives_ok($$update public.profiles set stripe_customer_id='cus_qa62', is_driver=true where id='a6200000-0000-4000-8000-000000000002'$$,'D2 service_role still writes stripe id and flags');
select lives_ok($$select public.begin_account_deletion('a6200000-0000-4000-8000-000000000003')$$,'D4 begin_account_deletion as service_role');
reset role;
select is((select count(*)::int from public.profiles where id='a6200000-0000-4000-8000-000000000004'),0,'D5 row 4 gone');
select isnt((select deletion_pending_at from public.profiles where id='a6200000-0000-4000-8000-000000000003'),null,'D6 pending stamp set');
select is((select stripe_customer_id from public.profiles where id='a6200000-0000-4000-8000-000000000002'),'cus_qa62','D7 stripe id stored');

-- E. begin_account_deletion / anonymize not exposed to members
select is(has_function_privilege('authenticated','public.begin_account_deletion(uuid)','execute') or has_function_privilege('anon','public.begin_account_deletion(uuid)','execute'),false,'E1 begin_account_deletion not executable by client roles');
select is(has_function_privilege('authenticated','public.anonymize_deleted_account(uuid)','execute') or has_function_privilege('anon','public.anonymize_deleted_account(uuid)','execute'),false,'E2 anonymize_deleted_account not executable by client roles');
select is(has_function_privilege('service_role','public.anonymize_deleted_account(uuid)','execute'),true,'E3 service_role may call anonymize_deleted_account');
select is(has_function_privilege('service_role','public.begin_account_deletion(uuid)','execute'),true,'E4 service_role may call begin_account_deletion');

-- F. delete-account flow end to end (U5)
select set_config('request.jwt.claim.role','service_role',true), set_config('request.jwt.claims','{"role":"service_role"}',true);
set local role service_role;
select lives_ok($$select public.begin_account_deletion('a6200000-0000-4000-8000-000000000005')$$,'F1 begin_account_deletion U5');
select lives_ok($$select public.anonymize_deleted_account('a6200000-0000-4000-8000-000000000005')$$,'F2 anonymize_deleted_account U5');
reset role;
select is((select count(*)::int from public.profiles where id='a6200000-0000-4000-8000-000000000005'),1,'F3 profile row still present before the auth delete');
select lives_ok($$delete from auth.users where id='a6200000-0000-4000-8000-000000000005'$$,'F4 auth.users delete (as table owner)');
select is((select count(*)::int from public.profiles where id='a6200000-0000-4000-8000-000000000005'),0,'F5 profile cascaded away');
select is((select count(*)::int from public.profiles where id='a6200000-0000-4000-8000-000000000001'),1,'F6 other profiles untouched');
select ok(true,'F7 (skipped, no supabase_auth_admin role in the shim; FK cascade runs as the table owner so client grants are not involved)');

-- G. sign-up through handle_new_user under claim variants
select set_config('request.jwt.claim.role','',true), set_config('request.jwt.claims','',true);
insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,email_change,email_change_token_new,recovery_token,is_sso_user,is_anonymous)
values ('00000000-0000-0000-0000-000000000000','a6200000-0000-4000-8000-000000000006','authenticated','authenticated','qa62-6@rapidual.test','x',now(),'{}','{"full_name":"Signup Six","is_admin":true}',now(),now(),'','','','',false,false);
select is((select full_name from public.profiles where id='a6200000-0000-4000-8000-000000000006'),'Signup Six','G1 sign-up creates the profile with full_name');
select is((select is_admin from public.profiles where id='a6200000-0000-4000-8000-000000000006'),false,'G2 metadata is_admin ignored');
select set_config('request.jwt.claim.role','anon',true), set_config('request.jwt.claims','{"role":"anon"}',true);
insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,email_change,email_change_token_new,recovery_token,is_sso_user,is_anonymous)
values ('00000000-0000-0000-0000-000000000000','a6200000-0000-4000-8000-000000000007','authenticated','authenticated','qa62-7@rapidual.test','x',now(),'{}','{"full_name":"Signup Seven"}',now(),now(),'','','','',false,false);
select is((select full_name from public.profiles where id='a6200000-0000-4000-8000-000000000007'),'Signup Seven','G3 sign-up with an anon claim in the session still creates the profile');
select set_config('request.jwt.claim.role','authenticated',true), set_config('request.jwt.claims','{"role":"authenticated"}',true);
insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,email_change,email_change_token_new,recovery_token,is_sso_user,is_anonymous)
values ('00000000-0000-0000-0000-000000000000','a6200000-0000-4000-8000-000000000008','authenticated','authenticated','qa62-8@rapidual.test','x',now(),'{}','{"full_name":"Signup Eight"}',now(),now(),'','','','',false,false);
select is((select full_name from public.profiles where id='a6200000-0000-4000-8000-000000000008'),'Signup Eight','G4 sign-up with an authenticated claim still creates the profile');
select is((select prosecdef from pg_proc where proname='handle_new_user' and pronamespace='public'::regnamespace),true,'G5 handle_new_user is security definer');
select is((select pg_get_userbyid(proowner) from pg_proc where proname='handle_new_user' and pronamespace='public'::regnamespace),'postgres','G6 handle_new_user owner postgres');

-- H. rows of another member survive everything
select is((select count(*)::int from public.profiles where id in ('a6200000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000002','a6200000-0000-4000-8000-000000000003')),3,'H1 U1 U2 U3 present at the end');

select * from finish();
rollback;
