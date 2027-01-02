# Driver pay and the Prop 22 guarantee

Migrations 0125 and 0151. Off until `driver_pay` says on. Have California counsel read this page and the driver terms before anyone is paid from it.

## Rates

Admin, Account, **Driver pay**, Rates. No release and no deploy.

| Rate | What it pays |
| --- | --- |
| Laundry stop | Each finished pickup or return, and a try when nobody's home |
| Store stop | On a store order by itself: the store, and the door |
| Store on a laundry trip | Each store picked up on the way. The door is already the laundry's stop |
| Engaged mile | Each mile during engaged time |

All of every tip goes to the driver. There is no setting for it, because Prop 22 doesn't allow one.

The first rates can start today. After that a new rate starts tomorrow at the soonest, so nobody's day changes under them. Old rates are kept. A "Pick up now" trip still pays what its offer said, and never pays twice.

There are no default rates. Until some are saved and have started, a route pays nothing, and a driver sees only their tips, even with the switch on.

## Engaged time

From when the driver accepts a stop to when it's done. A pickup is done when its bags are scanned in at WashHQ, or the shift ends. Stops held at the same time count once. Time after a canceled stop, and stops never finished, don't count.

**Accepting a whole route in the morning starts the clock for the whole route.** Waiting between windows counts, because the driver has already accepted.

## Engaged miles

The driver's phone reports where it is every 12 seconds while online. The server adds up how far it moved in each minute and keeps only the distance, never the places. Standing still adds nothing. A jump faster than 100 mph, a poor fix, or more than 15 minutes of silence isn't counted.

The count is never less than the straight line between the stops they finished. When the phone's count comes in under that line, the day is marked and Ops can correct it: the real miles, and where the number came from. A correction only goes up, and every one is kept with who made it.

## The guarantee

Over 14 days, Monday to the second Sunday, starting December 28, 2026:

- 120% of the minimum wage for engaged time, plus the state's rate for each engaged mile.
- The wage is the higher of California's and Orange County's. 2026: $16.90 and 37¢ a mile. 2027: $17.40 and 38¢. Both years are already in `prop22_rate_schedules`, from [DIR](https://www.dir.ca.gov/iwc/MW-2027.pdf) and the [State Treasurer](https://www.treasurer.ca.gov/prop-22). January 1 needs no change.
- Compared with stops, stores, trips, and miles. Never tips or cancel fees.
- If pay came in under, the difference is added once the 14 days are over, and goes out on the next payday.

Each period is kept in `driver_prop22_periods`.

## What it writes

Everything earned goes in `private.driver_ledger`, next to trips and tips, so the pay screen, Monday's payout, and Numbers agree. A row is never changed or deleted. If miles go up later, the difference is a new row.

## The files

**Payroll file**: one row for each driver, with pay by kind, tips, engaged time and miles, the guarantee, and the top-up. **Day by day file**: the same, by day. A file made before the 14 days end has `so-far` in its name.

## Turning it on

1. Save the rates.
2. For one driver: `update app_settings set value = value || '{"testers": ["THEIR-USER-ID"]}' where key = 'driver_pay';`
3. For everyone: `update app_settings set value = value || '{"enabled": true}' where key = 'driver_pay';`

Stops since the rates started are written down when it's turned on. Miles count only from then.

## Not in this

The health stipend is in `docs/california.md`. Occupational accident insurance, which Prop 22 also requires, is yours to buy.

## Undo

Turn the switch off. `supabase/rollbacks/0125_driver_pay.sql` refuses to run once a driver has earned route pay, because that money is theirs.
