# Retailer catalog sync and the same-day delivery badge

Local Orange County stores can import a catalog from Shopify, Square, or a CSV/TSV file, keep stock in sync, and paste a **Same-Day Local Delivery by Rapidual** badge onto their own site. Store names are text only. No retailer logos.

The switch is `app_settings.retailer_catalog_sync`. It ships as `{"enabled": false}`. Nothing syncs until that is turned on.

```sql
update public.app_settings
   set value = '{"enabled": true}'
 where key = 'retailer_catalog_sync';
```

## What gets stored

| Table | What it holds |
|---|---|
| `retailer_sync_connections` | Provider, shop identifier, Vault secret **names**, cursor, status. Never the token itself. |
| `retailer_sync_runs` | Audit log: trigger, counts, errors, dry-run or commit. |
| `retailer_catalog_external_map` | External SKU id ↔ Rapidual product id. |

Row access is retailer-scoped. A store runner reads their own rows. Writes go through the service role.

Put each token in Vault, then save only the secret name on the connection:

```sql
select vault.create_secret('shp_token_here', 'retailer_shopify_open_house', 'Shopify Admin token');
select vault.create_secret('webhook_secret_here', 'retailer_shopify_open_house_hook', 'Shopify webhook secret');

insert into public.retailer_sync_connections
  (store_id, provider, store_identifier, credential_ref, webhook_secret_ref, status)
values
  ('STORE_UUID', 'shopify', 'open-house.myshopify.com',
   'retailer_shopify_open_house', 'retailer_shopify_open_house_hook', 'active');
```

Use the same pattern for Square (`merchant_id` as `store_identifier`) and CSV (`store_identifier` can be `csv`).

## Edge Functions

| Function | Caller | Auth |
|---|---|---|
| `retailer-catalog-sync` | Store runner, admin, or the scheduled job | User JWT, service role, or `x-retailer-sync-secret` |
| `retailer-webhook-shopify` | Shopify | `X-Shopify-Hmac-Sha256` HMAC-SHA256 of the raw body |
| `retailer-webhook-square` | Square | `x-square-hmacsha256-signature` of `SQUARE_WEBHOOK_URL` + raw body |

Shopify and Square do not send a Supabase JWT. On the hosted project, set `verify_jwt = false` for the two webhook functions (and for `retailer-catalog-sync` if the scheduled job uses the shared secret). Each function still checks its own signature or caller.

```toml
[functions.retailer-catalog-sync]
verify_jwt = false

[functions.retailer-webhook-shopify]
verify_jwt = false

[functions.retailer-webhook-square]
verify_jwt = false
```

Secrets (names only; values are never committed):

```bash
supabase secrets set RETAILER_SYNC_SECRET=...
supabase secrets set SQUARE_WEBHOOK_URL=https://<ref>.supabase.co/functions/v1/retailer-webhook-square
# SQUARE_ENVIRONMENT=sandbox   # until the live Square app is ready
```

### On-demand sync

```bash
curl -X POST "$SUPABASE_URL/functions/v1/retailer-catalog-sync" \
  -H "Authorization: Bearer $USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"action":"sync","connectionId":"CONNECTION_UUID"}'
```

Scheduled sync: `{"action":"scheduled"}` with `x-retailer-sync-secret`.

### Shopify webhooks

In the Shopify admin, add webhooks to:

`https://<ref>.supabase.co/functions/v1/retailer-webhook-shopify`

Topics: `products/create`, `products/update`, `products/delete`, `inventory_levels/update`.

Shopify signs the raw body. The function compares `X-Shopify-Hmac-Sha256` with HMAC-SHA256 of that body and the Vault webhook secret. `X-Shopify-Shop-Domain` selects the connection.

A full sync reads Admin API products, variants, and inventory levels, then archives mapped ids the feed omitted. A webhook is incremental: it updates the products in the payload and leaves the rest.

### Square webhooks

Register:

`https://<ref>.supabase.co/functions/v1/retailer-webhook-square`

Events: `catalog.version.updated`, `inventory.count.updated`.

Square signs `notification URL + raw body` with the webhook signature key. Set `SQUARE_WEBHOOK_URL` to the exact URL registered with Square.

A catalog event re-reads Catalog and Inventory. An inventory event patches stock for the variation id.

## CSV / TSV template

Comma or tab. The first row is headers. Column names are matched loosely.

| Field | Accepted headers |
|---|---|
| Id | `sku`, `id`, `variant sku`, `product id`, `external_id` |
| Name | `name`, `title`, `product name` |
| Price | `price`, `variant price`, `price_cents` |
| Description | `description`, `body html` |
| Stock | `stock`, `quantity`, `qty`, `on hand` |
| Photo | `image`, `image src`, `image url` (https only) |
| Barcode | `barcode`, `upc` |
| Weight | `weight`, `grams`, plus optional `weight unit` (`g`, `kg`, `lb`, `oz`) |
| Size | `length`, `width`, `height`, plus optional `dimension unit` (`mm`, `cm`, `in`) |
| Bag fit | `bag fit` (`envelope`, `small`, `medium`, `large`, `oversized`) |

Example:

```csv
sku,name,price,quantity,description,weight,weight unit,length,width,height,dimension unit
C1,Lavender Candle,18.00,5,Soy wax,320,g,12,8,8,cm
C2,Birthday Card,6.00,20,Blank inside,40,g,,,,
```

Dry-run (no catalog write):

```json
{"action":"csv_preview","connectionId":"CONNECTION_UUID","csv":"sku,name,price\nC1,Lavender Candle,18.00\n"}
```

Commit uses `"action":"csv_commit"`. One bad row stops the commit. The report names the line.

Canonical SKU fields after any adapter: title, description, price in cents, stock quantity, weight and dimensions, bag-fit category for driver capacity, availability (`available`, `out_of_stock`, `archived`), and the store's text name.

A second sync with the same feed is a no-op. Out-of-stock rows keep stock at 0. Archived or missing full-sync rows hide.

## Drop-in badge

Paste this on a product or cart page. Replace the slug and the store's text name.

```html
<script src="https://rapidual.com/widget/rapidual-delivery-badge.js"
        data-store-slug="open-house-gifts"
        data-store-name="Open House Gifts"></script>
```

The script is in `packages/retailer-sync/widget/rapidual-delivery-badge.js`. It:

- Asks for a ZIP and checks Rapidual's 21 Orange County pilot ZIPs
- Shows same-day window copy for **8 AM–8 PM**
- Says the service is closed on **December 25** and **January 1**
- Deep-links to `https://rapidual.com/store/<slug>`
- Uses the store name as text. It does not load a logo.

Until `rapidual.com` hosts the file, serve that script from the same path on the retailer site or from this repository.
