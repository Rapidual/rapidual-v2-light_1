-- Rollback for 0078. Restores the 0044 Reports functions and drops ops alerts.
-- Safe to run when 0078 was never applied.

drop function if exists public.admin_reports(boolean, integer);
drop function if exists public.refresh_ops_alerts(timestamptz);
drop function if exists public.ops_alerts_enabled();
drop function if exists private.ops_upsert_alert(text, text, text, text, uuid, uuid, uuid, uuid, uuid, text);
drop function if exists private.ops_pickup_window_end(timestamptz);
drop function if exists private.ops_pacific_minute(timestamptz);
drop table if exists public.ops_alerts;
delete from public.app_settings where key = 'ops_alerts';

create or replace function public.problem_reports(p_resolved boolean default false, p_limit integer default 100)
returns table (
  id uuid, created_at timestamptz, issue text, details text, photo_path text, status text, resolved_at timestamptz,
  order_id uuid, retail_order_id uuid, customer_name text, customer_phone text, email_state text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can read reports' using errcode = '42501';
  end if;
  return query
    select c.id, c.created_at, c.issue, c.details, c.photo_path, c.status, c.resolved_at,
           c.order_id, c.retail_order_id, p.full_name, p.phone,
           case
             when e.claim_id is null then 'none'
             when e.sent_at is not null then 'sent'
             when e.attempts >= 20 then 'failed'
             else 'waiting'
           end
    from public.claims c
    left join public.profiles p on p.id = c.user_id
    left join private.report_emails e on e.claim_id = c.id
    where (c.status = 'resolved') = coalesce(p_resolved, false)
    order by c.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 200);
end;
$$;

create or replace function public.set_report_status(p_report uuid, p_resolved boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can close reports' using errcode = '42501';
  end if;
  update public.claims
  set status = case when p_resolved then 'resolved' else 'open' end,
      resolved_at = case when p_resolved then now() end
  where id = p_report;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.problem_reports(boolean, integer) from public, anon;
revoke all on function public.set_report_status(uuid, boolean) from public, anon;
grant execute on function public.problem_reports(boolean, integer) to authenticated;
grant execute on function public.set_report_status(uuid, boolean) to authenticated;
