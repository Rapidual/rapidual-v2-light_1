# After a deploy

```bash
pnpm pilot-smoke                          # only reads
pnpm pilot-smoke --write <project-ref>    # also books a pickup as someone who doesn't exist, and takes it back out
```

[testflight-preflight.md](testflight-preflight.md) asks whether we're ready for a pickup day. This asks whether what we just deployed works, and is locked.

## What it needs

From your own terminal, by name: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`. The Stripe key has to be a test one. With a live key it stops before its first call.

## What it checks

| | |
|---|---|
| Functions | Every one is deployed and awake, and turns away someone who isn't signed in. A forged Stripe webhook is refused |
| Locks | A visitor can't see or change a row in any table with people in it. A new table counts the day it's made. The server's own functions are closed |
| Stripe | The key works and is in test mode. The webhook points here, is on, and hears the five events it needs |
| With `--write` | Two throwaway customers sign in. One saves an address and books a pickup. The other can't see or change any of it. Nobody can make themselves an admin |

## What it leaves

Nothing about anyone. It deletes the pickup, both customers, and the Stripe test customer, then looks to be sure. One spent bag code stays, because a code is never used twice. So does the count of its calls, which the rate limit keeps. A run that was cut off is cleaned up by the next one, ten minutes later or more.

It books the last day that's open, so it's never on the board of a day you're planning. It never changes a webhook, a setting, or a row that isn't its own.

`e2e/smoke-local.mjs` proves all of this on every PR, and that it fails when a lock is taken away.
