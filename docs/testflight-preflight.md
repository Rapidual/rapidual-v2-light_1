# TestFlight preflight

Use this before every TestFlight build for the Newport Beach pickup on Thursday, December 31. The scripts and Maestro flows do the repeatable part. A real iPhone still has to prove the camera, Apple Pay, push, and background GPS.

Nothing here talks to hosted Supabase or live Stripe. Secret values stay in your own terminal.

## 1. One command on this checkout

```bash
bash scripts/preflight-release.sh
```

JSON for CI:

```bash
bash scripts/preflight-release.sh --json
```

Treat warnings as failures:

```bash
bash scripts/preflight-release.sh --strict
```

Exit `0` means pass. Exit `1` means fail. Exit `2` means the command was used wrong.

The script:

1. Reads `supabase/migrations/` for names, duplicate prefixes, strictly rising numbers, and SQL sanity. It prints every file above `0070`, from `0071` through the latest file on this branch.
2. Runs `deno check` on every `supabase/functions/*/index.ts` when Deno is installed. If Deno is missing, that step is a warning.
3. Checks Expo and EAS config, Stripe test-mode guardrails, the 21 pilot ZIPs, store copy (`Rapidual, Inc.`, `(714) 321-1421`, no `24/7`), no retailer logo files, no hardcoded Stripe secrets, and that the `.maestro/` checklist is present.

Hosted is at **0070**. Apply pending files with the existing deploy tools after this check is green. Do not apply migrations from this script.

## Is the pilot ready?

The command above checks this code. This one checks **what's really deployed**, too. Run it before the TestFlight build, and again the morning of the pickup.

```bash
pnpm pilot-preflight --ref a675af8 --day 2026-12-31
```

It prints a green or red line for each part, then READY or NOT READY:

- **This build**: Expo settings, test keys, the 21 ZIPs, the phone number, no retailer files, no keys in the code
- **Database**: every migration in that commit is applied
- **Functions**: every one is deployed and starts
- **Server jobs**: each one is on, ran in the last hour, and doesn't fail every time
- **Switches**: what's on that ships off
- **Pickup day**: open, with a route, and its stops on the map with a driver
- **People**: at least one admin, driver, and WashHQ person, and phones that get notifications
- **Stripe**: test keys on both sides, and no store payment with real money, so every one shows the red TEST ORDER box
- **Mapbox**: both tokens are good

Add `--same-day` for each store's branches, hours, items, and logo. Leave out `--ref` to compare with the code you have open.

**It only reads.** Each question to the database is in a read-only transaction. Functions are asked OPTIONS, which does none of their work. It never calls Stripe and never prints a key. Set these in your own terminal. Anything missing is "not checked", and not checked is not ready:

`SUPABASE_DB_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `EXPO_PUBLIC_MAPBOX_TOKEN`, `MAPBOX_SERVER_TOKEN`

It can't see the server's own copy of its keys, only that the ones you set are right. Use the same ones.

## 2. Maestro on a simulator

```bash
pnpm --filter @rapidual/consumer exec expo run:ios
maestro test .maestro/
```

Set the names in [.maestro/README.md](../.maestro/README.md). A simulator types bag tags because it has no camera.

Consumer checklist: cold start and Home, pilot ZIP eligibility, laundry ladder and promo, Shop names as text, Stripe test sheet, problem report, beta feedback with a screenshot.

Driver checklist: login, offer and accept, bag scan, WashHQ intake, proof of delivery, shift summary on Earnings.

## 3. Real iPhone hardware

Do these on the TestFlight build, Stripe test mode, Wednesday December 30 if you can.

| Check | Do this | Pass when |
|---|---|---|
| Camera barcode | Drive, open a stop, scan a real bag tag | The tag lands without typing |
| Apple Pay / card sheet | Account, Payment methods, Add payment method | Stripe's sheet opens. Close it. Use `4242…` only in test mode |
| Push | Account, Notifications, Allow. Assign a stop | The phone shows the notification |
| Background GPS | Drive, Go online, open Maps, come back | Still online. Customer map still moves |
| Cold start | Kill the app, open it | Home in a couple of seconds |
| Camera, back from Maps | With the scanner open, go to Maps for a minute, come back | The picture moves. It isn't frozen, and the light is off |
| Swipe twice | At a stop, swipe to confirm and swipe again right away | One pickup, not two |
| No signal | Airplane mode at a stop. Scan, swipe, turn it off | "Saved on this phone", then it sends by itself |
| Card sheet, lost signal | Test card. Turn on airplane mode as you tap Pay | It never says an order failed when the hold went through |
| Tap a notification with the app closed | Kill the app, then tap a swap, an arrival, and a delivery photo | Each opens its own order |
| Map, back from a locked phone | Lock the phone for two minutes while a driver moves | The dot and the minutes are current right away |

Then run the same Maestro folder against the phone:

```bash
maestro test --device "$MAESTRO_DEVICE_UDID" .maestro/
```

## 4. Stop

Stop and fix before TestFlight if the preflight fails, the app closes by itself, a live Stripe key is in a test build, a ZIP outside the 21 is accepted, a promo works twice for the same customer, or a store logo appears without written permission.
