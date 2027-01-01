# App Store listing

The text lives in one place, `apps/consumer/store.config.js`. A test checks it against Apple's length limits and our own facts: prices, hours, days, and cities. Change it when the app changes.

To send it to App Store Connect, from `apps/consumer`, with the reviewer's sign-in in your shell (names in that file):

```bash
eas metadata:push --profile production
```

It fills in the name, subtitle, promotional text, description, keywords, what's new, categories, copyright, links, and review notes. It doesn't submit anything. Nobody has run it yet.

It promises laundry only. `APP_LISTING_STORES=on` and `APP_LISTING_PICKUP_NOW=on` in front of the command add those two services, once they're really on.

Set these by hand, because the push doesn't: price (Free), age rating (4+), the App Privacy answers, and the screenshots. [app-store-submission.md](app-store-submission.md) has each one.

## Screenshots

Apple needs one set at 6.9 inches: 1320 by 2868. Take them on a real iPhone or in the simulator from the release build. Pictures from the web preview aren't the shipping app, so don't upload those.

| # | Screen | Caption |
|---|---|---|
| 1 | Home, 3 bags | Laundry, picked up |
| 2 | Price breakdown | $7 a bag. Down to $5. |
| 3 | Booking, pick a day | Choose your day |
| 4 | Track, driver on the map | See your driver |
| 5 | Order, custody timeline | Every bag, every scan |
| 6 | Receipt | Charged after we count |
| 7 | A store's shelves. **Only if stores are on,** and only a store that said yes | Local stores, same day |
| 8 | Pick up now, before you ask. **Only if it's on** | A driver today, 8 to 8 |

Use the review customer's account. Don't show another person's name, address, or face.
