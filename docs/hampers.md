# The hampers and their codes

Each black mesh hamper has one code printed on it for good: a white square code, and the same letters under it, like **RPD 4K7Q 9M**.

## How a day goes

1. **Pickup.** The driver scans the hamper. It becomes the next bag on that order.
2. **WashHQ.** Scan it in, and scan it out when it's clean.
3. **Back home.** Scan it into the car and at the door. Then it's free for the next order.

Can't scan it? Type the letters under the square. Case, spaces, and dashes don't matter. After 6 seconds with nothing read, the app says to pull the bag flat and try the light, and offers the phone's own scanner.

The old codes, like `RPL-7KQ4WMXR-B1` on a customer's phone, still work everywhere.

## What the app says when a scan is wrong

| What happened | What they read |
|---|---|
| It's on another order | That bag is already in use for Nora P. Check the code, or call us |
| We never printed it | We don't know bag RPD 9ZZZ 99. Check the code under the square and type it again |
| It isn't for this stop | That bag isn't on this order, or whose it is when it's on the driver's route |
| The same bag twice | RPD 4K7Q 9M is already scanned |
| One more than they booked | Take it, and WashHQ adds it at the count |
| We've been looking for it | Bring it to WashHQ, and use another one here |
| Some other square code | That isn't a bag code. It looks like RPD 4K7Q 9M |

At WashHQ, a hamper that's on no order is scanned with its order open. It goes on a bag that has no hamper yet. If every bag has one, it's added as one more, until the count.

## Load the codes we printed

On the server, after migration 0148:

```sql
select public.add_hampers(array['RPD 4K7Q 9M', 'RPD 2BBB 22']);
```

It says how many were new and lists anything that isn't a code. Running it again is fine. **Until the list has at least one code, any code in the right shape is taken.** That's so nobody is stuck at a door on day one. It also means a typing mistake gets in, so load the list before the hampers go out.

To stop using a hamper: `update public.hampers set retired_at = now() where code = 'RPD4K7Q9M';`

## White on black

Most codes are black on white, and some scanners only read those. Check yours before the first route, with a real hamper:

1. **iPhone, in the app.** Driver, a pickup, hold it about a foot away. Try it in the sun, in the shade, and at night with the light on.
2. **If it's slow,** use "Try the phone's own scanner," and tell us. That one is a different reader.
3. **A USB or Bluetooth scanner at WashHQ.** Turn on "inverse" or "reverse" QR in its manual. Many come with it off.

What the square itself has to say: the same letters, `RPD 4K7Q 9M`, with or without the spaces. A web address with the code in it works too, like `https://rapidual.com/b/RPD-4K7Q-9M`. Anything else won't be read as a bag.
