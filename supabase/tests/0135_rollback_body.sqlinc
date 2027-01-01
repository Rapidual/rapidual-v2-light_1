-- Undoes 0135. What desks wrote down goes with it.
drop trigger if exists stops_forget_desk on public.stops;
drop trigger if exists stops_door_zbuilding on public.stops;
drop function if exists public.set_building_person(uuid, text, boolean), public.save_building(uuid, jsonb), public.admin_buildings(), public.building_report(uuid, date, date), public.desk_spot(uuid, uuid, text, text), public.desk_undo(uuid, uuid, text), public.desk_record(uuid, uuid, text, integer), public.desk_day(uuid, date), public.my_buildings(),
  private.stop_building_words(), private.stop_forgets_desk(), private.desk_line(text, text), private.desk_stop(uuid, uuid), private.building_stops(uuid, date, date), private.desk_works_at(uuid), private.unit_of(text, text), private.door_key(text, text);
drop table if exists private.desk_spots, private.desk_handoffs, private.building_members, private.buildings;
delete from public.app_settings where key = 'building_portal';
