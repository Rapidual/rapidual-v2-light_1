# Release 1.2: deploy order

Everything after 1.1, plus Routing 1.0. **Nothing here has been run on the hosted project.** If 1.1 isn't deployed yet, do both in one sitting: follow `release-1.1.md` for the backups and secrets, then the steps here. They cover both.

Database, then functions, then the app build. The app already on phones keeps working after steps 1 and 2.

## 1. Database: 0071 to 0076, 0080 to 0083, 0086 to 0089

```bash
supabase db dump --db-url "$DATABASE_URL" -f backup-schema.sql
supabase db dump --db-url "$DATABASE_URL" --data-only -f backup-data.sql

python3 scripts/apply_migs.py --mode apply --check-only     # lists what's next, changes nothing
python3 scripts/apply_migs.py --fail-on-warning
python3 scripts/apply_migs.py --mode verify                 # must report no differences
```

The missing numbers belong to other pull requests: 0077 to #168, 0078 to #170, 0084 to #166, 0085 to #158. If one of those has merged, it's in the list too. That's fine. All but #158's have been tried together.

To go back, run `python3 scripts/rollback-migration.py <number>`, newest first. It deletes what the new features stored, and stops if there's money on record.

## 2. Functions

```bash
supabase functions deploy     # all of them. Redeploying one that hasn't changed is harmless
```

`MAPBOX_SERVER_TOKEN` is the only secret Routing needs, and it's already in the runbook. Without it, drive times are estimates from straight-line distance.

## 3. App build

One new build covers 1.1 and 1.2.

## 4. Switches

All off. Run each in the SQL editor, or leave it off. To turn one off again, use `false`.

| What people get | Command | Turn it on when |
|---|---|---|
| **Admin console:** today on a map, orders, refunds, daily numbers. Admins only | `update app_settings set value = value \|\| '{"enabled": true}' where key = 'admin_console';` | Right after deploying |
| **Rewash, refund, and damage claims** | `update app_settings set value = value \|\| '{"enabled": true}' where key = 'laundry_care';` | Launch day |
| **Scan clean bags out** at WashHQ, and each bag's times on Track | `update app_settings set value = value \|\| '{"outtake": true, "bag_times": true}' where key = 'laundry_care';` | WashHQ has practiced once |
| **Drive mode:** the planned route and arrival times | `update app_settings set value = value \|\| '{"enabled": true}' where key = 'drive_routing';` | One driver is ready to try it for a day |
| **A message at each step** | `update app_settings set value = value \|\| '{"stages": true}' where key = 'delight';` | A push has arrived on a real phone |
| **Arrival times for customers** | `update app_settings set value = value \|\| '{"eta": true}' where key = 'delight';` | Drive mode has been on for a week, and its times were right |
| **"Pick up now" first on Home** | `update app_settings set value = value \|\| '{"home": true}' where key = 'delight';` | The day on-demand opens |
| **Favorites, order again, swaps, store tracking** | `update app_settings set value = value \|\| '{"enabled": true}' where key = 'shop_plus';` | The day local stores open |
| **Bring a friend,** $5 each | `update app_settings set value = value \|\| '{"enabled": true, "friend_cents": 500, "credit_cents": 500}' where key = 'referrals';` | You've settled on the amounts |
| **Offer several stops at once** | `update app_settings set value = value \|\| '{"offers": true}' where key = 'drive_routing';` | Prop 22 is settled, and you've set what it pays |

See where everything stands:

```sql
select key, value from app_settings where key in ('admin_console', 'laundry_care', 'drive_routing', 'delight', 'shop_plus', 'referrals') order by key;
```

## 5. Check on a real iPhone

None of this has run on a phone yet.

- Open the app from closed. Home should be up in under 2 seconds.
- Open Orders, turn on airplane mode, close the app, and open it again. Your orders should still be there, with "Offline" and a time at the top.
- As a driver, accept a route, start a stop, and press Apple Maps and Google Maps.
- As an admin, open Account, then "Today on a map". The driver should be on the map.
