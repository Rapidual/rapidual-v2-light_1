# Speed

## January 1: shelves that start before the tap

The same harness as below: web build, processor slowed 4 times, 120 ms added to every request, middle of 5 runs. Not an iPhone.

| From a tap to something useful | Before, ms | After, ms |
|---|---|---|
| Open the app, to a Home you can use | 500 | 487 |
| A store, to its products | 242 | 207 |
| A product | 274 | 95 |
| A store with 490 products, to the first ones | 519 | 339 |
| Typing there, to the one it finds | 387 | 344 |

Web JavaScript stayed 4,575 KB. The iPhone Hermes bundle stayed 8.1 MB. A store's shelf starts loading when a finger lands on it, and a product opens from that shelf when it is already there.

## December 27: a lighter app, and long shelves

| | Before | After | |
|---|---|---|---|
| Our code inside the iPhone app | 10.74 MB | 8.44 MB | 21% smaller |
| The same, zipped, which is close to what's downloaded | 4.52 MB | 3.53 MB | 22% smaller |
| Pieces of code it's made of | 3,405 | 2,655 | |
| A store with 490 products, to the first ones | 2,034 and 2,288 ms | 583 and 543 ms | about 4 times faster |
| Typing in that store's search, to the one it finds | 6,797 and 6,879 ms | 627 and 638 ms | about 11 times faster |
| Open the app, to a Home you can use | 810 and 856 ms | 858 and 804 ms | the same |

Each time is the middle of 5 runs, done twice, the second time in the other order. Every other row in the December 25 table came out the same, give or take what two runs of one build differ by. **None of this is an iPhone's time.** Opening the app on a real one hasn't been measured. See "How it's measured."

- **Crash reporting is left out unless it's on.** It was 1.6 MB of code that did nothing without `EXPO_PUBLIC_SENTRY_DSN`. A build that has it on is 10.08 MB, 6% smaller than before.
- **Two libraries nobody used are gone:** `expo-auth-session`, and `react-native-url-polyfill`, which Expo already does. The bag tag's QR library also brought a web page parser along, and no longer does.
- **A store's page draws 24 products, then more as you scroll.** It drew up to 500 at once, and drew them all again for every letter typed.

## December 25

The middle of 7 runs, before and after, with the same taps each time.

| From a tap to something useful | Before, ms | After, ms | Faster by | Questions before | After |
|---|---|---|---|---|---|
| Open the app, to a Home you can use | 962 | 692 | 28% | 36 | 33 |
| Shop, to the stores | 154 | 147 | 5% | 5 | 2 |
| A store, to its products | 340 | 253 | 26% | 4 | 3 |
| A product | 397 | 115 | 71% | 4 | 3 |
| Orders, to the list | 154 | 115 | 25% | 5 | 5 |
| Track, to the order | 497 | 200 | 60% | 10 | 8 |
| Account | 165 | 138 | 16% | 6 | 6 |
| Payment methods | 105 | 109 | -4% | 0 | 0 |
| Addresses | 316 | 121 | 62% | 2 | 2 |
| Book, to a price you can confirm | 967 | 135 | 86% | 12 | 12 |

**How it's measured.** `node e2e/ui/speed.mjs --build DIR --label NAME` drives the web build with the processor slowed 4 times and 120 milliseconds added to every request, like a phone on LTE. The times aren't an iPhone's. The difference between two builds is the point. A real iPhone's numbers come from Xcode's Instruments, or the App Launch row in App Store Connect once people use it.

Opening the app now also loads booking, so its count includes 12 questions that used to wait until someone tapped Book. Without them it went from 36 to about 24.

## What changed

- **The same question is asked once.** Launch asked for orders, impact, and jobs three to five times each. Reads on their way at the same moment now share one answer. A read after a change is always a new one (`src/lib/steadyFetch.ts`).
- **No waiting to find out who's signed in.** Several screens asked the server who they were before asking for anything. The phone knows. The database still checks every request.
- **Screens open on what the phone already has,** then update. A product opens from its store's page, Track from the order in the list, Addresses from Home's list, and Home from last time's address. It lasts 10 minutes and is gone at sign-out (`src/lib/seen.ts`). Prices, stock, and money are always checked again by the server.
- **Loading starts early.** Booking loads once Home settles. A store starts loading when a finger lands on it.

About 1.6 MB of the 5.3 MB of JavaScript runs before the first screen, so there was little to win there.

## Keeping it

The `ui` job fails if opening the app asks more than 40 questions. Run the speed test before and after anything that touches launch or a list.
