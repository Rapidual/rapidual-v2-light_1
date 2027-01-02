# Starter catalogs and launch logos

Eleven CSVs. Six are the first products for the launch: Target, CVS, Sephora, Best Buy, The Home Depot, and Dick's Sporting Goods. Five are ready for next: [Walmart, Costco, Walgreens, Ulta, and Lowe's](#the-next-five). Each file has 25 to 30 everyday items. **None of them is laundry care.** We do the laundry, so detergent, pods, softener, dryer sheets, scent boosters, and stain removers are refused here, by the importer in Admin, and by the database. Dish soap and dishwasher packs are fine. The launch logos are in [../logos](../logos), named `<chain id>-1.png`. They stay out of the app bundle.

## Dry-run

The pack is `docs/same-day/logos`, named `sephora-1.png` and the rest as `<chain id>-1.png`. Short names like `target.png` still work. Then:

```bash
node scripts/same-day-upload-assets.mjs --logos-dir /path/to/logos
node scripts/same-day-upload-assets.mjs --logos-dir /path/to/logos --check-live
node --test scripts/same-day-upload-assets.test.mjs
```

`--dry-run` is the default. It checks each logo and every catalog row. `--check-live` also asks the product pages and photo links.

## Apply, after #227 and #228 are deployed

Use the publishable key and an admin's own sign-in. Do not use the service role key.

```bash
export SUPABASE_URL=https://YOUR_PROJECT.supabase.co
export SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
export SAME_DAY_ADMIN_EMAIL=admin@example.com
export SAME_DAY_ADMIN_PASSWORD=...
node scripts/same-day-upload-assets.mjs --logos-dir /path/to/logos --apply
```

## The next five

Walmart, Costco, Walgreens, Ulta Beauty, and Lowe's aren't in the launch. Adding them here puts nothing in the app. The script leaves them alone unless you name them:

```bash
node scripts/same-day-upload-assets.mjs --logos-dir /path/to/logos --only walmart,costco,walgreens,ulta,lowes
```

`walmart-1.png`, `costco-1.png`, `walgreens-1.png`, `ulta-1.png`, and `lowes-1.png` are in `docs/same-day/logos`, with `sephora-1.png`. Each is the official wordmark, about 1,000 pixels wide.

Every price, page, and photo came from the retailer's own site on December 31, 2026, and Walgreens' also on January 1, 2027. Prices move, so read them again before you put a store on sale.

| File | Items | How they were picked |
| --- | --- | --- |
| `walmart.csv` | 27 | Sold by Walmart, and in stock for pickup at the Huntington Beach store |
| `costco.csv` | 26 | The price shows to someone who isn't signed in, and the Fountain Valley warehouse had it. Nothing marked members only, so no Kirkland paper towels |
| `walgreens.csv` | 26 | Not marked out of stock at the Huntington Beach store. Prices are for one, without the buy-one-get-one deals |
| `ulta.csv` | 27 | One size and one price. Store stock wasn't checked |
| `lowes.csv` | 25 | In stock for next-day pickup at the Huntington Beach store |

**Costco.** Someone without a membership can buy these on costco.com, and pays a surcharge. Our driver needs a membership to shop the warehouse. See the pickup note in [branches.csv](../branches.csv). Warehouse prices can be lower than the ones here.

`weight` is blank where the page didn't say.

The script keeps each retailer's current status, uploads `logos/<chain_id>-<version>.png`, saves the catalog, and copies photos until none are left. Look at the shelf, then put items on sale in the app.
