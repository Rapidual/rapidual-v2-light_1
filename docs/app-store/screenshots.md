# App Store pictures

Eight screens of the real app, each at three sizes, with a caption on top. One command makes all 24 again after the app changes.

```bash
supabase start -x studio,imgproxy,logflare,vector,supavisor,mailpit,postgres-meta,edge-runtime
supabase db reset --local
node scripts/app-store/shots.mjs --build --no-shop   # the six that don't show the Shop
node scripts/app-store/shots.mjs --build             # all eight
```

They land in `app-store-shots/`, which git ignores. It takes about five minutes, most of it the build. Leave `--build` off to use the last one. On Linux, set `CHROME` to where Chrome is.

## The pictures

| # | Screen | Caption | Send it only if |
| --- | --- | --- | --- |
| 1 | Welcome | Laundry and Errands, One Trip. | Stores are on. With laundry alone, it promises errands nobody can book |
| 2 | Home, with impact | See what sharing saves | The impact card is on, and WashHQ's real address is set |
| 3 | Same-Day Stores, with Walmart and Costco first | Stores you know, today | Stores are on, and every store in it is open, in this order |
| 4 | Shop a store | Fill one cart | Stores are on |
| 5 | Book laundry | $5 to $7 a bag | Always |
| 6 | Follow it | Follow every step | Always |
| 7 | Your impact | Your impact, measured | Same as 2 |
| 8 | The driver's route | One driver, one route | Always. It shows laundry stops only |

`--only welcome,book,follow,drive` makes just those.

**Apple rejects a picture of something the app doesn't do.** Look down that last column on the day you submit.

**Picture 3 isn't the app's order yet.** Today the app puts Target first, and Walmart and Costco aren't part of the launch. To match it, open both in Admin, Stores, then run this on the server:

```sql
update public.chains set sort = -2 where id = 'walmart';
update public.chains set sort = -1 where id = 'costco';
```

**There's no picture of driver earnings.** No pay rates are saved, and a made-up one would look like an offer.

**The numbers skip 3 and 4 with `--no-shop`.** Those are the two store pictures, and they slot in when they're ready.

## The sizes

| Folder | Pixels | Apple's name for it | Needed |
| --- | --- | --- | --- |
| `6.3` | 1206 by 2622 | iPhone with Dynamic Island (medium display) | **Yes. This is the one Apple requires now** |
| `6.9` | 1320 by 2868 | iPhone with Dynamic Island (large display) | No, and worth sending. Big phones show it sharper |
| `6.5` | 1284 by 2778 | iPhone with Face ID (large display) | Only if you send no 6.9 |

Apple changed this in the fall of 2026. It used to be the 6.9. The script stops if a picture is the wrong size or has a see-through layer, which are the two things Apple's upload page refuses. From April 2027, Apple also wants the folding iPhone: see [upgrade-ios27.md](../upgrade-ios27.md).

Check [Apple's page](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications) before you upload.

## What's in them

- **Thomas is the customer and the driver, and he's made up.** So are his two shared trips, his 7.6 miles, and every other name and address, except the Newport Beach Civic Center. It all lives in the database on your computer.
- **Prices are real.** Bag prices and delivery come from the app. The items at Target are from our starter catalog, with the store's own names and prices.
- **The item pictures are our own drawings.** `--photos` uses each store's real photo instead. `--logos-dir <folder>` adds the logos. Use either one only if that store has said yes in writing, because the listing is an ad.
- **The map is the app's own drawing,** unless `EXPO_PUBLIC_MAPBOX_TOKEN` is set when you build.
- **The phone around each screen is a plain one.** It isn't Apple's.

These come from the web build, which is the same code as the iPhone app. A few things look a little different on a phone, like the map and the date picker. Hold the set up next to the TestFlight build before you upload it. If one doesn't match, take that screen on the phone.
