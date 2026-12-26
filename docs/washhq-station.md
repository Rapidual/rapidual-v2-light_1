# WashHQ plant station

Every laundry bag that reaches WashHQ is scanned here from intake to driver handoff. The plant address is still the Irvine placeholder, CA 92614, until the real hub is set.

The station is off until `app_settings.washhq_station` is `{"enabled": true}`.

## What you get

| Path | Role |
| --- | --- |
| `packages/washhq-ops` | Bag stages, SLA clock, wash-cost ledger, QR tag HTML |
| `supabase/migrations/0112_washhq_bag_tracking.sql` | `washhq_bag_events`, `washhq_bag_state`, `washhq_staging_bins` |
| `supabase/functions/washhq-station` | Signed-in WashHQ or admin actions |
| `apps/washhq` | Tablet and desktop station |

Plant stages: intake → washing → drying → folding → QC check → staged bin → driver handoff. A bag can leave that path for a damage hold or a rewash.

The SLA clock uses Monday to Friday, 8 AM to 6 PM Pacific. Saturday is closed. Friday pickups come back Monday. Christmas Day and New Year's Day stay on the closed list.

## Setup

1. Apply migration `0112` with the rest of the database. Keep reserved numbers `0102`–`0104` and `0107`–`0109` until those pull requests land. `0110`, `0111`, `0113`, and `0114` are already on main.
2. Deploy the function:

```bash
supabase functions deploy washhq-station
```

3. Give the station its public keys:

```bash
cp apps/washhq/.env.example apps/washhq/.env
# fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
pnpm install
pnpm --filter @rapidual/washhq dev
```

4. Sign in with an account whose profile has `is_washhq` or `is_admin`. Role flags are set on the server, not in this app.
5. Turn the station on:

```sql
update public.app_settings
set value = '{"enabled": true}'
where key = 'washhq_station';
```

The board stays empty until a real bag is at WashHQ. It does not invent orders.

## Scanner pairing

Use a USB or Bluetooth scanner that acts as a keyboard.

1. Pair the scanner in the tablet's Bluetooth settings, or plug in the USB wedge.
2. Open the station and tap the scan field.
3. Scan a bag tag. The scanner types the tag and sends Enter.
4. If a tag will not scan, type it, including the `RPL-` prefix, and press Enter.

The first scan records intake. Each later scan moves that bag one plant stage. QC needs a staging bin before the bag can wait for a driver.

## Label printing

1. Select the bag and tap **Print tag**.
2. The print view is a 4×6 inch label: QR, bag tag, order short code, customer initials, bag N of M, care flags, and the due-back window.
3. For a thermal printer, choose the 4×6 stock and 100% scale, no headers.
4. For a letter printer, print the same page and trim to the label.

The QR payload is the bag tag id, the same code drivers already scan.

## Deploy the web station

```bash
pnpm --filter @rapidual/washhq build
```

Serve `apps/washhq/dist` on the plant tablet browser. Keep the anon key in the build env. Never put the service role key in this app.

## Station actions

The function accepts POST JSON with the staff session:

- `status` — whether the station is on
- `queue` — live bags, bins, SLA alerts, wash-cost total
- `scan` — intake or advance one stage
- `hold` / `rewash` / `resume` — exception path
- `assign_bin` — QC to a staging bin
- `record_cost` — measured wash cost in cents
- `tag` — printable HTML for that bag

Events append to `washhq_bag_events`. Staff can read the tables. Writes go through the function.
