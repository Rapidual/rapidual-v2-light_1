# TestFlight Maestro flows

These flows drive the Rapidual iPhone app (`com.rapidual.consumer`) for the pre-TestFlight checklist. Drive, WashHQ, and Admin are modes in that same app. There is no separate driver binary.

Install the [Maestro CLI](https://maestro.mobile.dev/). Point the build at a test database and Stripe test mode. Never put secret values in these files.

## Environment variable names

Set these in your shell. Values stay out of git.

| Name | Used by |
|---|---|
| `MAESTRO_CUSTOMER_EMAIL` | Consumer flows |
| `MAESTRO_CUSTOMER_PASSWORD` | Consumer flows |
| `MAESTRO_DRIVER_EMAIL` | Driver flows |
| `MAESTRO_DRIVER_PASSWORD` | Driver flows |
| `MAESTRO_WASHHQ_EMAIL` | WashHQ intake |
| `MAESTRO_WASHHQ_PASSWORD` | WashHQ intake |
| `MAESTRO_BAG_TAG_1` | Bag scan, intake, proof of delivery |
| `MAESTRO_BAG_TAG_2` | Bag scan, intake, proof of delivery |
| `MAESTRO_PROMO_CODE` | Laundry checkout promo |
| `MAESTRO_IN_AREA_ADDRESS` | Pilot ZIP check, a street in one of the 21 ZIPs |
| `MAESTRO_OUT_AREA_ADDRESS` | Waitlist check, a street outside those ZIPs |
| `MAESTRO_STORE` | Optional local store name on Shop |
| `MAESTRO_PRODUCT` | Optional product name |

Optional Maestro `-e` flags: `CONFIRM=yes` books a pickup, `REQUEST=yes` asks for a driver, `COUNT=yes` swipes the WashHQ count, `SHEET=yes` types Stripe's test card on the sheet.

Pilot ZIPs (21): `92602` `92603` `92604` `92606` `92612` `92614` `92617` `92618` `92620` `92625` `92626` `92627` `92646` `92647` `92648` `92649` `92657` `92660` `92661` `92662` `92663`.

## Simulator

```bash
pnpm --filter @rapidual/consumer exec expo run:ios
maestro test .maestro/consumer-cold-start.yaml
maestro test .maestro/consumer-zip-eligibility.yaml
maestro test .maestro/consumer-laundry-checkout.yaml
maestro test .maestro/consumer-marketplace.yaml
maestro test .maestro/consumer-stripe-sheet.yaml
maestro test .maestro/consumer-problem-report.yaml
maestro test .maestro/consumer-beta-feedback.yaml
maestro test .maestro/driver-login.yaml
maestro test .maestro/driver-offer-accept.yaml
maestro test .maestro/driver-bag-scan.yaml
maestro test .maestro/driver-washhq-handoff.yaml
maestro test .maestro/driver-proof-of-delivery.yaml
maestro test .maestro/driver-shift-summary.yaml
```

Run the whole folder:

```bash
maestro test .maestro/
```

A simulator has no camera. Bag flows type the tag when `bag-tag-type` is on screen.

## Real iPhone

Build a TestFlight or development client onto the phone, then:

```bash
maestro test --device "$MAESTRO_DEVICE_UDID" .maestro/consumer-cold-start.yaml
maestro test --device "$MAESTRO_DEVICE_UDID" .maestro/
```

`MAESTRO_DEVICE_UDID` is the name of the variable. Read the UDID from `xcrun xctrace list devices` or Finder. Camera barcode scan, Apple Pay, push notifications, and background GPS still need the hardware checks in [docs/testflight-preflight.md](../docs/testflight-preflight.md).

## Flows

| Flow | What it proves |
|---|---|
| `consumer-cold-start.yaml` | Cold start, Home stays up after a kill, impact opens when counts exist |
| `consumer-zip-eligibility.yaml` | In-area pin and waitlist for an outside ZIP |
| `consumer-laundry-checkout.yaml` | Bag ladder `$7 / $6.50 / $6 / $5.50 / $5`, promo, one use, Pick up now price |
| `consumer-marketplace.yaml` | Shop browse, store names as text |
| `consumer-stripe-sheet.yaml` | Stripe card sheet opens and closes; Rapidual never sees the number |
| `consumer-problem-report.yaml` | Problem report submits |
| `consumer-beta-feedback.yaml` | Feedback tab, screenshot checkbox, send |
| `driver-login.yaml` | Driver sign-in and Drive |
| `driver-offer-accept.yaml` | Offer, pay, accept |
| `driver-bag-scan.yaml` | Two bag tags at pickup |
| `driver-washhq-handoff.yaml` | WashHQ scan-in and count |
| `driver-proof-of-delivery.yaml` | Return scan, optional photo, swipe complete |
| `driver-shift-summary.yaml` | Go offline, Earnings today and this week |
