# Rapidual public web (`rapidual.com`)

This app is the public Orange County site and the retailer door-QR portal. It lives only in `apps/web`. It does not change the iPhone app, driver tools, or the database.

## What is on the site

| Path | What it is |
| --- | --- |
| `/` | Landing page: dual-route story, bag-price calculator, 21-ZIP checker, coming-soon miles/CO₂, TestFlight CTA |
| `/retailers` | Store pitch, door-QR onboarding, inquiry form |
| `/store/[slug]` | Mobile storefront after a shopper scans a door QR |
| `/store/[slug]/qr` | Printable QR poster. The code opens `https://rapidual.com/store/[slug]` |
| `/track/[orderId]` | Safari tracking. UUID lookup when public Supabase keys are set. Shareable `rdl1.` tokens open the live tracking portal |
| `/privacy`, `/terms`, `/support` | App Store legal and help pages |
| `/.well-known/apple-app-site-association` | Universal Links for `/store/*` and `/track/*` |

Bag prices, ZIP codes, support phone, and hours come from `packages/shared` and `packages/utils`. Miles saved and CO₂ saved stay **Coming soon** until the real WashHQ street address is configured. The Irvine, CA 92614 placeholder is for routing and ETAs only.

## Run it locally

From the repo root, with pnpm 9.12:

```bash
pnpm install
pnpm --filter @rapidual/web dev
```

Open http://localhost:3000. The site works with no secrets. Tracking then shows a clear “not connected” state. The retailer form falls back to email and phone.

Copy `apps/web/.env.example` to `apps/web/.env.local` only when you have real public values. Never put a service-role key in this app.

## Publish on Vercel

1. Import the GitHub repo in Vercel.
2. Set **Root Directory** to `apps/web`.
3. Framework: Next.js. Install command: `pnpm install`. Build command: `pnpm build`. Output: leave the Next.js default.
4. Add the `rapidual.com` domain. At the registrar, point the apex and `www` at Vercel (A / CNAME records Vercel shows). Wait for HTTPS.
5. Optional environment variables:
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` — public anon key only, for `/track/[orderId]`
   - `RETAILER_INQUIRY_WEBHOOK_URL` — server-only webhook for store inquiries
   - `NEXT_PUBLIC_TESTFLIGHT_URL` — real TestFlight invite, when you have one
   - `NEXT_PUBLIC_WASHHQ_ADDRESS_LIVE=true` — only after the real WashHQ street address is set. Until then, leave it unset so impact stays Coming soon.

## Publish on Cloudflare Pages

1. Create a Pages project from the same repo.
2. Root directory: `apps/web`. Build command: `npx @cloudflare/next-on-pages@1` is **not** required for a first static-style preview, but this app uses Next.js route handlers (`/api/track`, `/api/retailer-inquiry`). Use the Next.js runtime Cloudflare documents for Pages, or put the same app on Vercel if you want those handlers without extra adapters.
3. Attach `rapidual.com` and turn on HTTPS.

If the API routes are not available on the host, tracking and the inquiry form still fail closed: no fake orders, and the form offers email.

## DNS and HTTPS

- Apex `rapidual.com` and `www.rapidual.com` should both serve this app.
- Force HTTPS at the host.
- After DNS propagates, open `https://rapidual.com/privacy`, `/terms`, and `/support`. Apple’s listing already points at those three URLs.

## Universal Links (Team ID)

The file `public/.well-known/apple-app-site-association` ships with:

- Bundle ID `com.rapidual.consumer` (from `apps/consumer`)
- Team ID placeholder `TEAMID`

Replace `TEAMID` with the Apple Team ID before Universal Links can open the iPhone app. The Team ID recorded in `docs/app-store-submission.md` is `T498D72B32`. Confirm it in Apple Developer → Membership, then change both `appIDs` entries from `TEAMID.com.rapidual.consumer` to `T498D72B32.com.rapidual.consumer` (or whatever Membership shows).

The iPhone app also needs the Associated Domains entitlement for `applinks:rapidual.com`. That entitlement is not added in this PR, because `apps/consumer` is owned by another team.

Serve the AASA file as `application/json` with no `.json` suffix. `next.config.ts` already sets that header.

Check:

```bash
curl -I https://rapidual.com/.well-known/apple-app-site-association
```

## Optional public env vars

See `.env.example`. Tracking never invents an order. If the keys are missing, the page says tracking is not connected. If the keys are set and the database returns no row the public site is allowed to read, the page says the order was not found.

Retailer inquiries POST to `/api/retailer-inquiry`. With no webhook, the API answers `delivered: false` and the page offers a mailto link built from `SUPPORT_EMAIL` in `packages/shared`.

## Checks

```bash
pnpm --filter @rapidual/web lint
pnpm --filter @rapidual/web typecheck
pnpm --filter @rapidual/web test
pnpm --filter @rapidual/web build
```

Root `pnpm test` also runs the `apps/web` Vitest files.
