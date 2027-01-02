# Logos and starter products: the exact contract

For whoever uploads the six launch logos and the first products. Everything here was run against a local copy of the database on December 27, 2026, as an admin, a customer, and a visitor.

**When:** after `#227` and `#228` are merged and their migrations (`0120`, `0121`) and the `copy-item-photos` function are deployed. Before that, none of it exists.

**The launch pack is `docs/same-day/logos/`, named `<chain id>-1.png`.** Retailer logos stay out of the app bundle. `bash scripts/preflight-release.sh --strict` fails when one is in `apps/consumer/assets`. The files go in Supabase Storage, by an admin, after the deploy. Nothing here uploads them.

## The short version

1. Sign in to the app as an admin: Account, Same-day orders, Retailers and items.
2. **Add logos.** Name the files `target.png`, `cvs.png`, `sephora.png`, `best-buy.png`, `home-depot.png`, `dicks.png`, and pick all six at once.
3. Open a retailer, **Add items from a file**, and pick a CSV made from [items-template.csv](items-template.csv).
4. Check the shelf it shows you, then put it on sale.

The app names the files, sets the types, and saves the paths. Use the rest of this page only to do it by script or from the Supabase dashboard.

## The six retailers

| `chains.id` | Shown as | Logo file for the app | Product photo folder |
| --- | --- | --- | --- |
| `target` | Target | `target.png` | `items/target/` |
| `cvs` | CVS | `cvs.png` | `items/cvs/` |
| `sephora` | Sephora | `sephora-1.png` | `items/sephora/` |
| `best_buy` | Best Buy | `best-buy.png` | `items/best_buy/` |
| `home_depot` | The Home Depot | `home-depot.png` | `items/home_depot/` |
| `dicks` | Dick's Sporting Goods | `dicks.png` | `items/dicks/` |

**Next, and not in the launch:** `walmart-1.png`, `costco-1.png`, `walgreens-1.png`, `ulta-1.png`, and `lowes-1.png` are in the pack with Sephora. Their products are in [starter-catalogs](starter-catalogs/README.md#the-next-five). Sephora's mark is black on clear, and the store tile is white, so it reads on a light screen.

The ids have underscores, never dashes. They're rows already. Don't add chains.

## The bucket

| | |
| --- | --- |
| Name | `retail-assets`. Migration `0120` makes it. Don't make it by hand |
| Who can see a file | Anyone with its address. The bucket is public, because shoppers see these |
| Who can add or replace one | A signed-in admin (`profiles.is_admin`), or the dashboard. A customer or a visitor gets "violates row-level security policy" |
| Who can delete one | Only the dashboard. There's no delete rule, so an admin's delete does nothing, without an error |
| Who can list it | Admins |
| Most a file can be | 5 MB (5,242,880 bytes) |
| Types it takes | `image/png`, `image/jpeg`, `image/webp`. **Not SVG** |
| Address | `<SUPABASE_URL>/storage/v1/object/public/retail-assets/<path>` |

Receipts go in `retail-receipts`, which is private. Don't put a picture there.

Use PNG or JPEG. The bucket takes WebP, but the app's own picker and the photo copier don't.

## Where files go

| | Path | The database checks it with |
| --- | --- | --- |
| Logo | `logos/<chain id>-<version>.png`, like `logos/best_buy-1.png` | `^logos/[a-z0-9_-]+[.](png\|jpg\|webp)$` |
| Product photo | `items/<chain id>/<name>.png`, like `items/target/A1-1.png` | `^items/[a-z_]+/[A-Za-z0-9_-]+[.](png\|jpg\|webp)$` |

- **Lowercase for logos.** `logos/Target.png` is refused.
- **`.jpg`, not `.jpeg`.** No spaces and no extra dots.
- **The columns hold the path, not the address.** `logos/target-1.png`, without `https://` and without `retail-assets/`. A full address is refused.
- **A new picture gets a new name.** Phones keep these files for a year, so a replaced file would keep showing the old one. The app adds a random id. By hand, count up: `-1`, `-2`.
- Set `cacheControl` to `31536000`.
- The database doesn't check that a product's photo is in its own retailer's folder. Get that right yourself.

## What a picture should look like

**Logos.** Every logo sits whole on a white tile, in light and dark mode, so use the full-color version on white or clear. A white logo would vanish.

| | |
| --- | --- |
| Format | PNG, clear or white background |
| Size | About 1000 pixels on the long side. Under 200 KB is plenty |
| Shape | Wide is best, about 2 to 1. Square works |
| Margins | Trim them. The app adds its own space |
| Smallest it's shown | 48 by 33 points, in the bag and on orders. Fine print won't read there |

**Product photos.** Each one sits whole in a white square.

| | |
| --- | --- |
| Format | JPEG or PNG |
| Size | 1000 by 1000 pixels is right. The copier refuses one whose long side is under 300 |
| Shape | Square. The copier refuses anything longer than 3 to 1 |
| Weight | Under 5 MB. Under 300 KB loads fast |
| Background | White |

Only the copier checks size and shape. A photo you upload yourself isn't checked, so look at it on the shelf.

## Logos by script or dashboard

**By script, as an admin.** Use the publishable key and an admin's own sign-in, not the service role key, so the storage rules still apply:

```ts
const path = `logos/${chainId}-1.png`;
await supabase.storage.from("retail-assets").upload(path, bytes, { contentType: "image/png", cacheControl: "31536000", upsert: false });
await supabase.rpc("set_chain", { p_chain: chainId, p_status: currentStatus, p_logo_path: path, p_logo_rights: "Founder approved for TestFlight, December 26, 2026" });
```

`p_status` has to be the retailer's **current** status (`draft`, `live`, or `paused`). `set_chain` sets it every time, so sending `draft` for a live retailer takes it off sale.

**In the dashboard.** Upload to `logos/` in `retail-assets`, then run this in the SQL editor. `set_chain` says "Admins only" there, because the editor isn't signed in as anyone:

```sql
update public.chains set logo_path = 'logos/target-1.png', logo_rights = 'Founder approved for TestFlight, December 26, 2026' where id = 'target';
```

**Check all six:**

```sql
select c.id, c.logo_path, o.id is not null as file_is_there
from public.chains c left join storage.objects o on o.bucket_id = 'retail-assets' and o.name = c.logo_path
where c.launch order by c.sort;
```

**Take a logo down.** One retailer: set its `logo_path` to null. All of them, right away: `update app_settings set value = value || '{"show_retailer_logos": false}' where key = 'same_day';`. The names show instead.

## Products

### The file

`sku,name,detail,category,price,url,image,max`, or a product feed from an affiliate network as it is.

| Column | Has to be there | Rules | A feed may call it |
| --- | --- | --- | --- |
| `sku` | Yes | 1 to 60 letters. Once per file. **It's how an item is found next time** | `id`, `item id`, `mpn`, `gtin` |
| `name` | Yes | 2 to 120 letters | `title`, `product name` |
| `price` | Yes | $0.50 to $250.00, like `12.99`. A `sale price` wins | `current price`, `retail price` |
| `url` | Yes | The item's own page, `https://`, up to 500 letters | `link`, `product url`, `buy url` |
| `image` | To sell it | An `https://` link to its photo, up to 1,000 letters. Anything else is ignored, and you add the photo by its SKU | `image link`, `image url` |
| `detail` | No | Size, count, or color. Cut at 80 letters | `size`, `color`, `shade` |
| `category` | No | The aisle. The last part of `Home > Kitchen > Mugs`. "Popular" if it's empty | `product type`, `google product category` |
| `max` | No | 1 to 12. 4 if it's empty | `limit`, `max qty` |
| `weight` | No | `3.5 lb`, `56 oz`, `1.6 kg` | `shipping weight` |

Use real items, prices, and links. Every price is what a shopper sees before we buy, so a made-up one is a promise we'd break.

### What happens to it

1. The app reads the file and lists each line it can't use, and why.
2. `review_chain_items(p_chain, p_rows)` lists what we won't sell: prescriptions, cough medicine, tobacco, alcohol, and so on. The rules are in `private.blocked_item`, in `0121`.
3. `save_chain_items(p_chain, p_rows)` saves up to 500 rows a call. One blocked row refuses the whole call. A SKU that's already there is updated, so loading a file twice adds nothing. New ones start as `draft`.
4. `copy-item-photos` copies each linked photo into `items/<chain id>/`, 20 a call. Call it until `left` is 0. What went wrong with one is in `chain_items.image_problem`.
5. Look at the shelf, then `publish_chain_items(p_chain, p_items)` puts up the ones with a photo.

By script, `p_rows` is a list of `{ sku, name, detail, category, price_cents, product_url, max_qty, image_url }`. Note the names: `price_cents` is a whole number, and the photo's link is `image_url`.

**Photos without a link.** In the app, open the retailer, tap Add photos, and pick files named by SKU: `A1.png` goes with SKU `A1`. By script, upload to `items/<chain id>/`, then `set_chain_item(p_item, p_status, p_image_path, p_image_rights)`.

**An item can't go on sale without a photo.** The database refuses it.

### Before a retailer can go live

`set_chain(..., 'live')` refuses until the retailer has one branch a person has checked and one item on sale. Every launch retailer has branches with a full week of hours. Two CVS branches are missing Friday: see [branch-hours.md](branch-hours.md).

None of this shows a customer anything. That takes `same_day.enabled`, or your id in `same_day.testers`: see [Same-Day Stores](../same-day-stores.md).

## Done when

- [ ] The check above shows six rows, each with a path and `file_is_there` true.
- [ ] Each of the six addresses opens in a private browser window.
- [ ] On an iPhone, all six look right in light and dark mode.
- [ ] `select chain_id, count(*) filter (where status = 'live'), count(*) filter (where image_path is null), count(*) filter (where image_problem is not null) from public.chain_items group by 1;` shows no missing or failed photo you want to sell.
- [ ] `git status` shows no picture files.
