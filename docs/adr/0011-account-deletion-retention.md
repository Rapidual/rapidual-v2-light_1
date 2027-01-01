# ADR 0011: What account deletion keeps

## Status

Accepted for build 6.

## Retention rule

An active order blocks deletion. The member sees exactly: "We'll finish returning your bags first".

An order is active when laundry is not delivered or canceled, or when a delivered laundry order is still unpaid or failed (`unpaid`, `method_saved`, `charging`, `failed`, or `payment_needed`). A store order that is not delivered or canceled is active too. The Stripe customer is not deleted while deletion is blocked. The member sees exactly: "We'll finish returning your bags first".

When nothing is active, delete the account and the personal data. Do not delete the order. Keep the payment and tax record on the order and retail-order rows:

- amounts (`amount_cents`, `tip_cents`, `subtotal_cents`, bag counts, prices)
- dates (`scheduled_for`, `created_at`, `counted_at`, and the retail order timestamp)
- Stripe charge ids (`stripe_payment_intent_id`, `stripe_tip_payment_intent_id`)
- ZIP, copied off the address onto `orders.zip` and `retail_orders.zip` before the address row is deleted

Remove the member link and the personal fields: `user_id`, name, phone, street address, notes, and photos. Saved cards are removed by deleting the Stripe customer. The saved payment-method id on the order is cleared. Stripe keeps its own charge records; those ids are how we point at them.

## Decision

Full cascade of orders was rejected. A deleted login must not destroy the books. `user_id` is nullable and `ON DELETE SET NULL`, so deleting the auth user cannot remove orders, retail orders, or ratings.

Personal rows are hard-deleted in the same transaction: addresses (after the ZIP is copied), push tokens, standing pickups, subscription preference rows, notifications, referrals, loyalty points, chat, and claims. Custody photos, claim photos, and stop proof photos are deleted, including the storage objects. There is no separate receipts table today; the order and retail-order money columns are the receipt. If a `receipts` table appears later, the same function nulls its personal columns and leaves amounts, Stripe ids, and ZIP.

The edge function verifies the caller's JWT and ignores any user id in the body. It uses the service role only after that check. The order is: refuse an active order or an open PaymentIntent, mark `profiles.deletion_pending_at`, remove photo files with the Storage API, anonymize in one transaction, delete the Stripe customer, then delete the auth user last. A failure stops there and leaves the login in place. `deletion_stripe_customers` keeps the Stripe customer id after anonymize clears the profile, so a retry can still delete it. Idempotency key `delete-customer-<user id>`. A missing customer counts as success. Members cannot clear `deletion_pending_at`. A raw delete of the auth user does not remove bucket files, because hosted storage rejects SQL deletes of `storage.objects`; those files wait for a later Storage API cleanup. Apple is revoked before the anonymize step (below).

Photo files are removed with the Storage API (`storage.from(bucket).remove`), not only by deleting `storage.objects` rows. Driver copies of the member's name are stripped from `notifications` and from `push_dispatches` when that table exists.

Sign in with Apple is revoked with `POST https://appleid.apple.com/auth/revoke` (B-116, December 2026). On an iPhone the app shows the Apple prompt right before it deletes and sends the new authorization code. The function exchanges it, keeps the token, and revokes it. Without a new code it uses the token stored at sign-in. With neither, it logs that and finishes the deletion, as Apple's TN3194 asks.

If Apple cannot be reached or refuses our key, the deletion stops with the login in place, and the customer can try again. If `APPLE_TEAM_ID`, `APPLE_KEY_ID` or `APPLE_PRIVATE_KEY` is missing, an Apple account's deletion does not start and nothing is deleted. The client secret is signed for each request, so there is no six-month secret to renew.

## Rollback

`supabase/rollbacks/0011_account_deletion.sql` drops the auth.users trigger and its function, both booking guards, `delete_custody_storage`, the other functions, their grants, the Apple token table, the ZIP columns, and `deletion_pending_at`, and restores `ON DELETE CASCADE`. It creates no policies. It will not restore `NOT NULL` while any anonymized row still has a null `user_id`. `supabase/tests/0011_rollback.sql` applies that file and asserts the objects are gone.

## Added in 0131

- It also waits for a "Pick up now" in progress, a hold a bank hasn't let go of, and a driver who is on the way to a stop or has someone's bags.
- Weekly pickups end in the same transaction. The words the customer agreed to stay, with the day and `deleted` as the reason.
- Four places kept something after the rest was cleared: Ops alerts, messages to staff, the words of a store rating, and what was pushed to their own phone. They're cleared now, with a store order's delivery photo. Only staff messages are searched for the name, and only a first and last name, so another customer's message is never changed.
- Driver pay, hours, and accident reports are kept as they were. Counsel should set how long.
