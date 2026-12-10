# backend/

Reserved for server-side logic that can't live in the client. The live functions
are in `supabase/functions/`:

- **Stripe** — save a card at schedule time, charge the per-bag ladder after the
  WashHQ count, marketplace checkout from the server catalog, tips, and a
  signature-checked webhook. There are no subscriptions.
- **Account deletion and push** — `delete-account`, `send-push`.
- **Route distances** — `compute-route-distances` measures driver-days. It refuses while the WashHQ depot coordinates are null.

The Stripe **secret** key and service-role key live in the function env, never
in `apps/consumer`.
