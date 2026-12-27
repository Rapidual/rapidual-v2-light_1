# Unit economics and investor metrics

**For the numbers you run the business on, use Books: [books.md](books.md).** It reads driver pay from the real ledger, keeps store purchases apart, and uses Stripe's own fees. This page is the older investor export.

Admin-only engine for per-order contribution margin, combined-route density, customer cohorts, and ZIP density. Every figure is read from hosted orders, stops, shifts, payouts, claims, and configured costs. A missing input stays missing. The engine does not invent a wash cost, a Stripe fee, a driver payout, or a CO₂ number.

The switch is `app_settings.unit_economics_engine`. It ships as `{"enabled": false}`. The export function answers only when that switch is on and the caller is a signed-in admin.

## Contribution margin

For one paid order:

```
gross
  laundry: bags × ladder tier + on-demand trip fee + night fee
           1 bag $7.00, 2 × $6.50, 3 × $6.00, 4 × $5.50, 5+ × $5.00
  shop:    delivery fee + retailer commission on confirmed items
  cart:    retail subtotal (cart checkout stores no delivery fee)
− promo / referral discount     laundry gross − amount charged, when both are known
= net revenue
− Stripe fee                    charged × stripe_fee_bps / 10_000 + stripe_fee_fixed_cents
− driver payout                 accepted offer pay, tips excluded
− Prop 22 adjustment            max(0, allocated floor − driver payout)
− wash cost                     counted bags × wash_cost_per_bag_cents
− refunds                       Stripe amount_refunded, including a 48-hour rewash refund
− claim payout                  damage paid on the card or by hand, capped at $100
= contribution margin
```

A free rewash has zero revenue and still takes wash cost and driver cost.

If any required input is missing, `contribution_margin_cents` is `null` and `missing_inputs` names the gap. Typical gaps:

| Gap | Meaning |
| --- | --- |
| `washhq_bag_count` | WashHQ has not counted the bags |
| `wash_cost_per_bag` | `economics_cost_assumptions.wash_cost_per_bag_cents` is null |
| `stripe_fee_rate` | Stripe bps or fixed fee is null |
| `driver_payout` | No accepted offer pay is stored for the order |
| `prop22_floor` | Engaged seconds and meters were not recorded |
| `retail_delivery_fee` / `retailer_commission` | Shop order is missing a stored fee or rate |
| `unpaid_order` | The card has not been charged |

Prop 22 uses the published California floor: 120% of the state minimum wage for engaged time, plus the year's mile rate ($0.37 in 2026, $0.38 in 2027). The floor is computed only from recorded engaged time and meters.

## Combined routes and CO₂

A driver-day is combined when it has both laundry stops and retail or shop stops. Combined-route share is combined driver-days divided by driver-days with stops. Drops per driver-hour uses completed drops and closed `driver_shifts` on that Pacific day. Missing shift hours leave the rate null.

Miles saved and CO₂ follow the same rule as Impact:

- WashHQ origin must be confirmed (`depots.washhq.is_placeholder = false` and coordinates present).
- Telemetry must be stored Mapbox measurements, not the fallback matrix.
- Otherwise `co2_status` is `coming_soon`, and miles and grams are `null`.

The factor is 400 g CO₂ per vehicle mile (US EPA EPA-420-F-23-014). Placeholder Irvine coordinates are never published.

## Cohorts, LTV/CAC, ZIP density

Repeat rate for 30, 60, and 90 days: among customers whose first paid order is at least that many days before `as_of`, the share who placed a second paid order within that window. If nobody has aged into the window, the rate is null.

LTV is average known contribution margin per paying customer. It stays null while any included order has a null margin. CAC is `economics_cost_assumptions.cac_cents`. LTV/CAC is null until both are known.

ZIP density lists all 21 Orange County pilot ZIPs, including ZIPs with zero paid orders in the range.

## Configure real costs

Wash cost, Stripe fees, and CAC start unset. After the WashHQ invoice and the live Stripe rate are known:

```sql
insert into public.economics_cost_assumptions (
  effective_on, wash_cost_per_bag_cents, stripe_fee_bps, stripe_fee_fixed_cents, cac_cents, notes
) values (
  '2026-12-28', <wash_cents>, <bps>, <fixed_cents>, <cac_cents>, 'WashHQ invoice and Stripe live rate'
);
```

Use the real integers. Do not paste a placeholder. A later `effective_on` applies from that day forward. Leave a column null to keep flagging that cost.

Turn the engine on only after an admin is ready to export:

```sql
update public.app_settings
set value = '{"enabled": true}'
where key = 'unit_economics_engine';
```

## Export a snapshot

`POST /functions/v1/economics-export` with an admin session.

```json
{
  "action": "refresh",
  "from": "2026-12-28",
  "to": "2026-12-30",
  "format": "json",
  "audience": "investor"
}
```

- No session or a bad token: `401`
- Signed in, not admin: `403`
- Switch off: `403`
- `action: "refresh"` upserts `economics_daily_rollups` for each day in the range
- `format: "csv"` downloads orders (default), or `report: "daily"` / `report: "zips"`
- `audience: "investor"` (default) strips customer ids, order ids, names, phones, emails, and addresses
- `audience: "accounting"` keeps order id and customer id for reconciliation, still without contact fields

Investor JSON is the data-room snapshot: assumptions, order lines, daily rollups, cohorts, ZIP density, combined-route share, and CO₂ status.

## Tables

`economics_cost_assumptions` and `economics_daily_rollups` are admin-read, service-role-write. Customers cannot see them. Migration `0114` adds both tables and the off-by-default switch. Numbers `0102`–`0104`, `0107`–`0109`, and `0112` stay reserved for open pull requests.
