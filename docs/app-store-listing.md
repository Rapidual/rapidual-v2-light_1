# App Store listing

The text lives in one place, `apps/consumer/store.config.js`. A test checks it against Apple's length limits and our own facts: prices, hours, days, and cities. Change it when the app changes.

To send it to App Store Connect, from `apps/consumer`, with the reviewer's sign-in in your shell (names in that file):

```bash
eas metadata:push --profile production
```

It fills in the name, subtitle, promotional text, description, keywords, what's new, categories, copyright, links, and review notes. It doesn't submit anything. Nobody has run it yet.

It promises laundry only. `APP_LISTING_STORES=on` and `APP_LISTING_PICKUP_NOW=on` in front of the command add those two services, once they're really on.

Set these by hand, because the push doesn't: price (Free), age rating (4+), the App Privacy answers, and the screenshots. [app-store-submission.md](app-store-submission.md) has each one.

Every field on one page, with its length, the age rating, the privacy answers, and the reviewer's notes: [app-store/metadata.md](app-store/metadata.md).

## Screenshots

One command makes all eight, at every size Apple takes, or the six that don't show the Shop. [app-store/screenshots.md](app-store/screenshots.md) has it, and says which ones to leave out if a service is off.
