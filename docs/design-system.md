# Design system

What Rapidual's screens are built from. The rules behind it are in `docs/design-principles.md`.

Everything here is in `packages/ui`. If a screen needs something that isn't, add it there first.

## Color

Defined once, in `packages/ui/src/theme/palette.json`.

| Name | Light | Dark | Use |
| --- | --- | --- | --- |
| `bg` | `#F5F7FA` | `#0B1220` | Behind everything |
| `surface` | `#FFFFFF` | `#121C2E` | Cards and sheets |
| `surface2` | `#EEF1F6` | `#1A2740` | Fields, quiet buttons, chips |
| `line` | `#D9DEE7` | `#2A3A57` | Borders and dividers |
| `ink` | `#101828` | `#EEF2F8` | Main text |
| `ink2` | `#4A5568` | `#B4BFD1` | Supporting text |
| `ink3` | `#5F6B7A` | `#8C99AE` | Captions, icons, disabled text |
| `primary` | `#1B365D` | `#8FB3E8` | The main button, links, what's selected |
| `onPrimary` | `#FFFFFF` | `#1B365D` | Text on `primary` |
| `accent` | `#FFC61E` | `#FFC61E` | Small highlights only |
| `danger` | `#B3261E` | `#F2817A` | Trouble, and actions that can't be undone |

**How to use them**

- In a class: `bg-surface`, `text-ink-2`, `border-line`. These follow the theme on their own.
- In code: `useColors()` from `@/theme/tokens`, inside the component. Reading a color outside a component would lock it to one theme.
- **On `primary`, always use `onPrimary`.** White is wrong there in dark mode.
- Older `navy-*` and `orange-*` class names point at the same colors. Use the names above in new code.

`__tests__/dark-mode.test.tsx` fails if a customer screen writes a color by hand, or if any of these pairs drops below 4.5 to 1. Exceptions are listed there with a reason. For example, a bag's QR code is always dark on white, or a scanner can't read it.

## Light and dark

- **Customer screens** follow the phone's setting.
- **Drive** follows the phone too, so a driver has the light theme in the sun and the dark one at night. Its map is Mapbox's day style, then its night style.
- **WashHQ and Admin** are always dark.
- `<ThemeProvider scheme="dark" roomy>` also makes buttons bigger, for drivers. Dark alone doesn't.
- A React Native `Modal` draws outside the screen, so it needs its own `ThemeProvider`. `ConfirmSheet` already does this.

## Type

The iPhone's own font, at Apple's sizes. `<Text variant="…">`

| Variant | Size | Use |
| --- | --- | --- |
| `metric` | 44 | One big number |
| `display` | 34 | A very large title |
| `title1` | 28 | Screen titles |
| `title2` | 22 | Section and sheet titles |
| `headline` | 17, semibold | Row and card titles |
| `body` | 17 | Text |
| `subhead` | 15 | Quieter text |
| `footnote` | 13 | Notes under something |
| `caption` | 12 | Labels |

- Text always grows with the phone's setting. Don't turn that off or shrink it to fit. Let it wrap, and stack a row with `useLargeText()` when it gets tight.
- Prices and times stop at 2× so they stay on one line. Tab labels stop at 1.5×.
- Numbers that change use `fontVariant: ["tabular-nums"]`.

## Space and corners

- Space is in steps of 4: 4, 8, 12, 16, 20, 24, 32, 40, 56. The edge of a screen is 20.
- Corners: chips 12, cards 18, large panels 24, sheets 28.

## Parts

| Part | For |
| --- | --- |
| `Screen`, `useScrollEnd()`, `useBarEnd()` | A page that clears the notch, the tab bar, and the home bar |
| `Card` | A group of related things |
| `ListGroup`, `ListRow` | Settings-style lists |
| `Button` | `primary`, `secondary`, `ghost`, `destructive`. One primary on a screen. |
| `Input` | A field with a visible label |
| `ConfirmSheet` | Asking before something that can't be undone. Shows its own error, so they can try again right there. |
| `EmptyState` | Nothing here, with what to do about it |
| `LoadState` (in the app) | Loading, or it didn't load and "Try again" |
| `StatusChip`, `Badge` | A short state |
| `PriceText`, `EtaText` | Prices and times |
| `SwipeToConfirm` (Drive) | Pickups, deliveries, and charges. A pocket can't do it. |

## Words

- Buttons start with a verb and use sentence case.
- Dates come from `packages/shared/src/dates.ts`. A test fails if a screen formats one by hand.
- The support phone and email come from `packages/shared/src/support.ts`.
- "WashHQ," "Pick up now," and "Rapidual" are always written that way.

## Loading

- A list or card that's loading shows `<Skeleton label="Loading your orders" />`, its own shape with nothing written in it. `<LoadState>` does this for you, and handles the error too.
- A spinner is only for something small that's busy: a button, a photo, the wait for a driver.
- Never put words or numbers in a placeholder. Someone could read them as real.

## Motion and feel

- `useReduceMotion()` starts out true. Nothing moves until the phone says it may.
- `tick`, `success`, and `failure` from `@/lib/haptics`. Use one when something the person did lands, or when it doesn't: a scan, an order placed, a driver found. Not on every tap.

## See it all

In a development build, open Account, then "Parts (development only)". It shows every part in light, dark, and the driver look. The page isn't in the app people download.
