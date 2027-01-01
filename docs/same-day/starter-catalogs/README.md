# Starter catalogs and launch logos

These six CSVs are the first products for Target, CVS, Sephora, Best Buy, The Home Depot, and Dick's Sporting Goods. Each file has 25 to 30 everyday items. **None of them is laundry care.** We do the laundry, so detergent, pods, softener, dryer sheets, scent boosters, and stain removers are refused here, by the importer in Admin, and by the database. Dish soap and dishwasher packs are fine. The picture files stay out of git.

## Dry-run

Put the six logo PNGs in one folder, named `target.png`, `cvs.png`, `sephora.png`, `best-buy.png`, `home-depot.png`, and `dicks.png`. Then:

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

The script keeps each retailer's current status, uploads `logos/<chain_id>-<version>.png`, saves the catalog, and copies photos until none are left. Look at the shelf, then put items on sale in the app.
