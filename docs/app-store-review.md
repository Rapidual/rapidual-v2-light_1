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
3. As the customer, book a pickup for the first open day. Saving a card doesn't charge it. Rapidual charges after WashHQ weighs the bags, so cancel the pickup when the review ends.
4. In Admin, open Assign and give that pickup to the review driver.
5. In App Store Connect, under App Review Information, enter both sign-ins and paste the notes below. Never put the passwords in this repository.

## Notes to paste for Apple

> Rapidual picks up, washes, and returns laundry in Newport Beach, Irvine, and Costa Mesa, California. The customer account has an address in the service area, so you can book from anywhere.
>
> The driver account shows background location. Sign in, open Account, switch to Drive, and tap Go online. Rapidual shares the driver's position with customers on their route while the driver is online. Tap Go offline to stop. Customers are never asked for background location.
>
> Payments use Stripe because Rapidual sells a physical service, not digital content.
>
> To delete an account, open Account, Legal, Delete account.

## Privacy answers for App Store Connect

Copy these from `privacyManifest` in `apps/consumer/app.config.ts`. Every type is linked to the account, used for App Functionality only, and not used for tracking: name, email address, phone number, physical address, precise location, photos or videos, payment info, purchase history, customer support, user ID, device ID, and other user content.

If you turn on error monitoring or product analytics later, update the manifest and these answers in the same release.
