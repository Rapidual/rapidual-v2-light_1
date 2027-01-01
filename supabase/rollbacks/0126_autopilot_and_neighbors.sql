-- Undoes 0126. Weekly plans go. Pickups it already booked stay booked, and credits already given stay given.
do $$ begin if exists (select 1 from pg_extension where extname = 'pg_cron') then perform cron.unschedule(jobid) from cron.job where jobname = 'autopilot'; end if; end; $$;
create or replace function private.earn_referral()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  r public.referrals;
  v_max integer := coalesce((select (value ->> 'max_friends')::integer from public.app_settings where key = 'referrals'), 20);
begin
  select * into r from public.referrals where user_id = new.user_id;
  if r.referred_by is null or r.thanks_cents is null or coalesce(new.amount_cents, 0) <= 0 then return new; end if;
  -- One at a time for each person, so two friends finishing together can't pass the limit.
  perform pg_advisory_xact_lock(hashtextextended('referral:' || r.referred_by, 0));
  if (select count(*) from public.customer_credits where user_id = r.referred_by and reason = 'thanks') >= v_max then return new; end if;
  -- Two accounts at one door is one household, not a friend.
  if exists (select 1 from public.addresses a join public.addresses b on lower(btrim(a.line1)) = lower(btrim(b.line1)) and coalesce(lower(btrim(a.line2)), '') = coalesce(lower(btrim(b.line2)), '') and a.zip = b.zip
    where a.id = new.address_id and b.user_id = r.referred_by) then return new; end if;
  if private.give_credit(r.referred_by, r.thanks_cents, 'thanks', new.user_id) then
    perform private.tell(r.referred_by, 'You earned $' || to_char(r.thanks_cents / 100.0, 'FM990.00'), 'A friend''s first laundry is done. It''s ready for your next pickup.', '/refer', 'referral-' || new.user_id);
  end if;
  return new;
exception when others then
  -- A thank-you never stops a delivery.
  raise warning 'referral credit failed for order %: %', new.id, sqlerrm;
  return new;
end;
$$;
drop function if exists public.decide_neighbor(uuid, boolean), public.neighbor_board(), public.neighbor_link(), private.thank_neighbor(uuid, uuid, integer), public.note_card_print(uuid, text), public.autopilot_tick(timestamptz),
  public.skip_autopilot(date, boolean), public.stop_autopilot(), public.pause_autopilot(integer), public.save_autopilot(uuid, timestamptz, integer, text, text), public.my_autopilot(), private.autopilot_slots(uuid), private.require_autopilot();
drop table if exists private.referral_results, private.card_prints, public.autopilot_days, public.autopilots;
delete from public.app_settings where key = 'autopilot';
