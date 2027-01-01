# WashHQ's bench

One screen for the people washing: Rapidual on an iPhone, or the web build on a tablet, signed in as WashHQ. It adds to the Intake tab they already use. Migration 0124.

## What they do

1. **Scan it in.** Each scan checks a bag in and brings its order to the top, with how that customer likes it in large type: no scent or regular, cold or warm, hang dry or tumble dry, and their note.
2. **Flag it.** Stain, Damage, Missing item, or Something else, then a photo. It lands on the admin Reports list with the photo, and on every admin's phone. The customer hears nothing until Ops decides what to say.
3. **Move it along.** Received, Washing, Ready to go back. The same buttons as before. The count still charges the card.
4. **Ready to go back.** When the last bag is clean, the order gets one row in `return_handoffs`. Admin's Assign stops shows "Clean, and ready to go back" on that stop.

Photos go in the staff member's own folder, not the order's, so a customer can't open one we haven't talked to them about.

## What dispatch reads

`ready_returns(date)` lists each clean order whose return is due by that day: the stop, bags, when it was ready, its driver, and where it goes. Admins and the server can call it. Routing doesn't use it yet. That change belongs in Routing.

## Something from a store, on the same trip

With `laundry_add_on` on, a customer with a laundry stop in the next three days, a live store on the way, and no store order on it yet sees one card on Home. The price is `bundle_cents` in the `same_day` setting, $3.99.

When their laundry is ready, they get one push about it, but only if they turned on "Offers when a driver is coming" in Notifications. It starts off for everyone. Apple's rule 4.5.4 allows an offer by push only to people who asked for them.

## Turning it on

Both ship off. In the SQL editor, for one person first, then everyone:

```sql
update app_settings set value = value || '{"testers": ["THEIR-USER-ID"]}' where key = 'plant_station';
update app_settings set value = value || '{"enabled": true}' where key = 'plant_station';
```

`laundry_add_on` works the same way, and needs `same_day` on too.

## Undo

Turn the switch off. Everything goes back to the Intake tab as it was, and no bag or order changes. `supabase/rollbacks/0124_plant_station.sql` removes the tables.
