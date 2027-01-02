# Seeing what breaks

Two things tell us when something goes wrong. Both are built, and both are off until someone adds a key. With the keys missing, nothing is sent, nothing fails, and the app is smaller.

| | What it catches | Off until |
|---|---|---|
| **Crash reports** | The app crashing on someone's phone, and a server function failing | `SENTRY_DSN` |
| **Alerts** | Errors our own server wrote down, like a payment that doesn't add up, sent every five minutes | See [BACKEND.md](BACKEND.md), "Backend error alerts" |

## Turn crash reports on

About fifteen minutes. Sentry has a free plan.

1. **Make the account.** At sentry.io, make an organization called `rapidual`, and two projects: `consumer` (React Native) and `server` (Deno). Each one has its own DSN, which is an address to send reports to.
2. **The app.** Each command asks for the value, so it doesn't land in your shell history.

   ```bash
   eas env:create --environment production --name SENTRY_DSN --visibility plaintext
   eas env:create --environment production --name SENTRY_AUTH_TOKEN --visibility secret
   ```

   The first is the `consumer` DSN. The second is from Sentry, Settings, Auth Tokens, with permission to upload releases. It makes crashes show our code in place of scrambled letters. Do the same with `--environment preview` for TestFlight, which reads that one.
3. **Build the app.** The DSN goes in while it's being built, so phones that already have the app keep sending nothing until they get the new one.
4. **The server.** No deploy and no build. The next failure is reported.

   ```bash
   supabase secrets set SENTRY_DSN="$SERVER_DSN"
   ```

   `SENTRY_ENVIRONMENT` is optional. Without it, reports say `production`.
5. **Tell people, before the build goes out.**
   - App Store Connect, App Privacy: add **Crash Data**, for App Functionality, not linked to the person, not for tracking. The app's own privacy file adds it by itself.
   - The privacy page: add Sentry to the companies we use. "Sentry: crash reports, with no name or contact details."

## Check that it works

- **Server:** look in the `server` project after the next failure. Each report has the function's name on it. An answer under 500, like a declined card, is never one.
- **App:** open the app from TestFlight and use it for a day. The Releases page in `consumer` shows the new version once one phone has opened it.
- **Readable code:** open any crash. If it shows file names from `apps/consumer`, the upload worked.

An update sent over the air has its own code, so it needs its own upload. After `eas update`, with the token in your shell:

```bash
cd apps/consumer && npx sentry-expo-upload-sourcemaps dist
```

## What's in a report, and what isn't

**In it:** what broke, where in our code, the app's version, the kind of phone, and a random number for that install, so one phone crashing ten times counts once. From the server: the function's name and the status it answered.

**Taken out on the phone or the server, before it's sent:** names of people and of their phone, emails, phone numbers, street addresses, map positions, card numbers and last fours, Stripe's ids, sign-in tokens, and everything after the `?` in a web address. The server never includes the request. Nothing printed to the console or tapped on is kept. There are no screenshots, no recordings of the screen, and no speed tracking.

**The limit:** it finds things by their shape and by what they're called. A name on its own, typed into the middle of an error message, has neither. So an error message in our code never includes a name.

`packages/utils/src/monitoring.ts` does the cleaning for both, and `monitoring.test.ts` holds what it has to catch.

## Turn it off

- **Server:** `supabase secrets unset SENTRY_DSN`. It stops right away.
- **App:** delete the variable from EAS and build again. To stop phones that already have it, turn off the DSN in Sentry, under Client Keys.

## Good to know

- `SENTRY_DSN` and `EXPO_PUBLIC_SENTRY_DSN` both work for the app. If both are there, the second wins.
- A build with no `SENTRY_AUTH_TOKEN` skips the upload and still finishes. `plugins/withSentrySkipUpload.js` does that.
- One kind of failure is sent once a minute from each running copy of a function, so an outage doesn't use up the free plan.
- **Not covered on purpose:** `stripe-webhook`, which writes its own errors for the alerts, and the routing functions nothing calls yet. To add one, use `serve("its-name", …)` from `_shared/crash.ts` where it says `Deno.serve`.
- If alerts also go to Sentry (`ALERT_DESTINATION=sentry`), a payment failure can show up twice. Send alerts by email to keep them apart.
