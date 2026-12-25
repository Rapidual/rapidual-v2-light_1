# App Review accounts

Apple's reviewers sign in and use the app. They need a customer account and a driver account, because the driver side is why the app asks for location in the background.

## Rehearse on your computer

`scripts/seed-app-review.mjs` makes both accounts on local Supabase. It refuses any other server.

```sh
supabase start
SUPABASE_SERVICE_ROLE_KEY=<local key from "supabase status"> \
REVIEW_PASSWORD=<12 characters or more> node scripts/seed-app-review.mjs
```

## Set up the real review (founder)

No script touches the hosted project. Make the accounts the way a customer would:

1. In the App Store build, sign up as the review customer. Use an email you can read. Add an address in 92660.
2. Sign up as the review driver with a second email. In Supabase, open `profiles` and set `is_driver` to true for that account.
3. As the customer, book a pickup for the first open day. The App Store build takes real cards, so use one of yours. Saving it doesn't charge it. Rapidual charges after WashHQ counts the bags, so cancel the pickup when the review ends.
4. In Admin, open Assign and give that pickup to the review driver.
5. In App Store Connect, under App Review Information, enter the customer's sign-in and attach the driver's. Never put the passwords in this repository.

## Notes for Apple

They're in `apps/consumer/store.config.js`, and `eas metadata:push` sends them. App Store Connect has room for one sign-in, so use the customer's there and attach the driver's in a text file under App Review Information.

## Everything else

The whole submission, step by step, is in [app-store-submission.md](app-store-submission.md): the privacy answers, moving to real money, screenshots, and what Apple checks.
