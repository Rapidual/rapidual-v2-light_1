-- Rollback for 0050. Applications and their history are deleted. Drivers who
-- were approved stay drivers. Empty the driver-documents bucket in the Storage
-- screen first: SQL can't delete the files.
drop function if exists public.review_driver_application(uuid, text, text, boolean);
drop function if exists public.submit_driver_application();
drop function if exists public.driver_application_missing(uuid);
drop function if exists public.add_driver_document(text, text);
drop function if exists public.save_driver_application(text, text, text, text, text, integer, text, text, date, date);
drop function if exists public.driver_applications_open();
drop policy if exists "applicant adds driver documents" on storage.objects;
drop policy if exists "applicant or admin reads driver documents" on storage.objects;
drop function if exists public.can_edit_driver_application();
drop table if exists public.driver_application_events;
drop table if exists public.driver_documents;
drop table if exists public.driver_applications;
delete from public.app_settings where key = 'driver_applications_open';

create or replace function public.protect_profile_roles()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.is_driver is distinct from false
         or new.is_washhq is distinct from false
         or new.is_admin is distinct from false then
        raise exception 'You cannot change is_driver, is_washhq, or is_admin'
          using errcode = '42501';
      end if;
    elsif new.is_driver is distinct from old.is_driver
       or new.is_washhq is distinct from old.is_washhq
       or new.is_admin is distinct from old.is_admin then
      raise exception 'You cannot change is_driver, is_washhq, or is_admin'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop table if exists private.driver_grants;

-- The bucket goes only when it's empty, so no driver's documents are lost.
do $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.buckets b where b.id = 'driver-documents' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
end $$;
