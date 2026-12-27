import { palette, type ColorScheme } from "@rapidual/ui";

/** Where a bank's page sends someone back to. `app/+native-intent.tsx` hands it to Stripe, and nobody sees a page for it. */
export const STRIPE_RETURN = "rapidual://stripe-redirect";
export const isStripeReturn = (url: string): boolean => /^(rapidual:\/{2,3}|\/)?stripe-redirect([/?#]|$)/.test(url);

/** Apple Pay needs the merchant linked to the app in Apple's portal and a build that says so. Off until both. */
export const APPLE_PAY = process.env.EXPO_PUBLIC_APPLE_PAY === "1";

const look = (scheme: ColorScheme) => {
  const c = palette[scheme];
  return {
    primary: c.primary, background: c.bg, componentBackground: c.surface, componentBorder: c.line, componentDivider: c.line,
    primaryText: c.ink, secondaryText: c.ink2, componentText: c.ink, placeholderText: c.ink3, icon: c.ink2, error: c.danger,
  };
};
const button = (scheme: ColorScheme) => ({ background: palette[scheme].primary, text: palette[scheme].onPrimary });

/** The same in every sheet: our name, our colors, and only what the server can charge. */
const EVERY_SHEET = {
  merchantDisplayName: "Rapidual",
  // The server charges cards. A Link wallet would save fine here, then fail after the wash.
  link: { display: "never" as const },
  ...(APPLE_PAY ? { applePay: { merchantCountryCode: "US" } } : {}),
  appearance: {
    colors: { light: look("light"), dark: look("dark") },
    shapes: { borderRadius: 14 },
    primaryButton: { colors: { light: button("light"), dark: button("dark") }, shapes: { borderRadius: 28 } },
  },
};

/** Pays or holds money now. A bank's page can come back by itself. */
export const paySheet = (paymentIntentClientSecret: string) => ({ ...EVERY_SHEET, paymentIntentClientSecret, returnURL: STRIPE_RETURN });

/**
 * Saves a card for later. It gets no way back on purpose: with one, Stripe also offers
 * wallets that leave the app, like Cash App, and the server can't charge those after a wash.
 */
export const saveSheet = (setupIntentClientSecret: string) => ({ ...EVERY_SHEET, setupIntentClientSecret, primaryButtonLabel: "Save card" });
