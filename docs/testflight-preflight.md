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

Then run the same Maestro folder against the phone:

```bash
maestro test --device "$MAESTRO_DEVICE_UDID" .maestro/
```

## 4. Stop

Stop and fix before TestFlight if the preflight fails, the app closes by itself, a live Stripe key is in a test build, a ZIP outside the 21 is accepted, a promo works twice for the same customer, or a store logo appears without written permission.
