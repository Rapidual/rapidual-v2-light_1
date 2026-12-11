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

The edge function verifies the caller's JWT and ignores any user id in the body. It uses the service role only after that check. The order is: refuse an active order or an open PaymentIntent, mark `profiles.deletion_pending_at`, remove photo files with the Storage API, anonymize in one transaction, delete the Stripe customer, then delete the auth user last. A failure stops there and leaves the login in place. `deletion_stripe_customers` keeps the Stripe customer id after anonymize clears the profile, so a retry can still delete it. Idempotency key `delete-customer-<user id>`. A missing customer counts as success. Members cannot clear `deletion_pending_at`. A raw delete of the auth user does not remove bucket files, because hosted storage rejects SQL deletes of `storage.objects`; those files wait for a later Storage API cleanup. Apple revoke stays best-effort and is logged, not returned to the client.

Known issue, left as-is for a CTO decision: B-116 Sign in with Apple revoke. The call is still made when a refresh token and client secret exist, and a missing secret is logged without blocking deletion.

Photo files are removed with the Storage API (`storage.from(bucket).remove`), not only by deleting `storage.objects` rows. Driver copies of the member's name are stripped from `notifications` and from `push_dispatches` when that table exists.

Sign in with Apple is revoked with `POST https://appleid.apple.com/auth/revoke` when we have a stored refresh token. The native sign-in exchanges Apple's authorization code and stores that token for the service role only. If `APPLE_CLIENT_SECRET` / `SUPABASE_AUTH_APPLE_SECRET` is not set, or no token was stored, the function logs that and continues. A failed revoke is logged and does not block deletion.

## Rollback

`supabase/rollbacks/0011_account_deletion.sql` drops the auth.users trigger and its function, both booking guards, `delete_custody_storage`, the other functions, their grants, the Apple token table, the ZIP columns, and `deletion_pending_at`, and restores `ON DELETE CASCADE`. It creates no policies. It will not restore `NOT NULL` while any anonymized row still has a null `user_id`. `supabase/tests/0011_rollback.sql` applies that file and asserts the objects are gone.
