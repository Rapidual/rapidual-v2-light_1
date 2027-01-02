# Getting ready for the iOS 27 SDK

Written January 1, 2027. Version numbers were read from npm and Expo's own pages that day.

## The short version

- **From April 2027, Apple takes only apps built with Xcode 27.** TestFlight too. Apple gives the month, not the day. Plan on **March 1**.
- **Today's app can't be built that way.** Built with Xcode 27, an app on Expo 56 closes as it opens. iOS 27 needs something called scenes, and Expo 56 doesn't have them.
- **Do it in two steps.** Expo 57 now, which is small. Expo 58 in the spring, which is bigger.
- **January's release doesn't need any of this.** Xcode 26 builds are fine until April. Apps already in the store stay there.

Step 1 is done in code, in [a draft pull request](https://github.com/Rapidual/rapidual-v2-light_1/pull/262). Every test passes with no app code changed. It still needs a real iPhone.

## What moves

| | Now | Step 1: Expo 57 | Step 2: Expo 58 |
| --- | --- | --- | --- |
| Expo | 56 | 57.0.34 | 58.1.5 |
| React Native | 0.85.3 | 0.86.3 | 0.88.2 |
| React | 19.2.3 | 19.2.3 | 19.3.0 |
| Xcode 27 | Closes as it opens | Works, with `enableSceneSupport` on | Works by itself |
| `@stripe/stripe-react-native` | 0.64.0 | **0.64.0, the same** | 0.81.0 |
| `@rnmapbox/maps` | 10.3.2 | 10.3.2, the same | 10.3.20 |
| NativeWind | 4.2.6 | 4.2.6, the same | 4.2.7 |
| expo-router | 56.2 | 57.0.32 | 58.1.2 |
| Reanimated, Worklets | 4.3.1, 0.8.3 | 4.5.1, 0.10.1 | 4.7.1, 0.13.3 |
| Gesture Handler | 2.31 | 2.32 | **3.3, a new major version** |
| Screens | 4.25.2 | 4.26 | 4.31 |
| Sentry | 7.11.0 | 7.11.0, the same | **8.28.1, a new major version** |
| TypeScript | 5.9 | 5.9 | 6.0, which Expo asks for |

## Step 1: Expo 57

**Changes that could break us**

| | What changes | For us |
| --- | --- | --- |
| React Native 0.86 | Meant to have no breaking changes | Typecheck, lint, 1,278 unit tests, and 1,201 app tests pass unchanged |
| Scenes | iOS starts the app and hands it links in a new way | One setting. Links from texts, notification taps, and Sign in with Apple all need a try on a real phone |
| A task that runs while the app is closed | With scenes, iOS can wake a closed app and its code won't start. [Expo has it open](https://github.com/expo/expo/issues/52878) | We have one background task, a driver's location. It runs while the app is open behind Apple Maps, not after iOS closes it, so this shouldn't touch it. Try it on a phone anyway |
| Liquid Glass | Xcode 27 gives system buttons and bars Apple's glass look, and the setting to refuse it is gone | Look at every sheet, tab bar, and date picker |
| Mapbox, Stripe, NativeWind, expo-router | No version we need to change, or no change that touches our code | Mapbox has an open report with Expo 57, but only with a setting we don't use (`useFrameworks`) |

**How to do it**

1. Ship January's release first, on Expo 56.
2. Update the draft pull request from `main`. Its `iphone` check builds the real app with Xcode 27, opens it, and plays every flow.
3. The pull request raises the app's version to 1.3.0. Over-the-air updates go by version, and this one can't reach a phone on the old build. If January's release is already 1.3.0, go one higher.
4. It also names an Xcode 27 `image` in `apps/consumer/eas.json`. Expo picks Xcode 26 for version 57 by itself. The names are on [Expo's build page](https://docs.expo.dev/build-reference/infrastructure/).
5. Build for TestFlight. Do section 1 of [app-store-submission.md](app-store-submission.md) on a real iPhone, and one driver route with the phone locked.
6. Submit it.

**How long, as an estimate:** the code is done. One TestFlight build, and half a day of trying it on a phone. A day more if Mapbox or Stripe has a surprise.

**To undo it:** go back to the commit before it, and build again. Nothing on the server changes.

## Step 2: Expo 58

Not urgent once step 1 ships. Worth doing by summer, because new versions of Stripe's library need it: Stripe 0.86 and up needs Expo 58.

| | What changes | For us |
| --- | --- | --- |
| Stripe 0.64 to 0.81 | Seventeen releases at once | The most careful one. Test every way a card is used: save, hold, charge, retry, 3D Secure, and Apple Pay |
| Gesture Handler 2 to 3 | New major version | Our own code uses it in one place, the wrapper around the app. Try every swipe anyway |
| Sentry 7 to 8 | New major version | Two of our build plugins change what Sentry adds. Check both |
| expo-router | Its insides were rebuilt. Custom navigators and `expo-router/react-navigation` can break. Stack headers go clear on iOS 26 and up | We use neither, and draw our own headers. The website build needs `output` set, and ours is |
| NativeWind 4 | Nobody has published that version 4 works with React Native 0.88. Version 5 is a release candidate | Stay on 4.2.7 and look at every screen. If it breaks, this step waits for NativeWind 5 |
| Mapbox | 10.3.20 | Same warning about `useFrameworks`, which we don't use |
| React Native 0.87 and 0.88 | Old pieces are gone: `InteractionManager`, `Touchable`, `Modal`'s `animated`, and some of `StatusBar`. Types are stricter | A search of our code finds none of those. Four places name a view's type, and may need a line changed |
| iPhone apps can be resized | Portrait-only isn't promised on the folding iPhone | Check booking, a store's shelves, and a driver's stop at the wider size |
| `enableSceneSupport` | Expo does it by itself | Take our setting out |

**How long, as an estimate:** two to three days of work, most of it Stripe and looking at screens, then two or three days of TestFlight.

## Also changing in April

From April 2027, Apple also wants screenshots for the iPhone Duo, its folding phone: 1398 by 2034 closed, or 2007 by 2853 open. That's for apps built with the iOS 27.1 SDK or later. Step 1 puts us there.

## Where this comes from

- [Expo 57](https://expo.dev/changelog/sdk-57) and [Expo 58](https://expo.dev/changelog/sdk-58) release notes
- [Moving from Expo 57 to 58](https://expo.dev/blog/how-to-upgrade-to-sdk-58), and [the same for expo-router](https://docs.expo.dev/router/migrate/sdk-57-to-58.md)
- [Scenes on iOS 27, and staying on Expo 57](https://github.com/expo/fyi/blob/main/ios-scene-lifecycle.md)
- [Expo's build machines, and which Xcode each has](https://docs.expo.dev/build-reference/infrastructure/)
- [Stripe's library](https://github.com/stripe/stripe-react-native), [Mapbox's open report](https://github.com/rnmapbox/maps/issues/4409), and [NativeWind's releases](https://github.com/nativewind/nativewind/releases)
- Library versions: the list inside `expo@57.0.34` and `expo@58.1.5` on npm
- Apple's April date was read from other sites quoting Apple's September 9, 2026 notice. Check it on [Apple's own page](https://developer.apple.com/news/upcoming-requirements/) before you count on it.
