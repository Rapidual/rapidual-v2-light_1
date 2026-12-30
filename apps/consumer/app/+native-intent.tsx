import { isStripeReturn } from "@/lib/cardSheet";
import { fromWeb, noteLink } from "@/lib/links";

/** Every link that opens the app comes through here first. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    if (!isStripeReturn(path)) {
      const link = fromWeb(path) ?? path;
      // Someone signed out goes to the welcome page first. This is where they were headed.
      noteLink(link);
      return link;
    }
    // Back from a bank's page. Stripe finishes the payment, and the screen underneath stays where it was.
    // Optional native module. Expo Go does not ship it, so this stays a require.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { handleURLCallback } = require("@stripe/stripe-react-native") as { handleURLCallback?: (url: string) => Promise<boolean> };
    void handleURLCallback?.(path).catch(() => undefined);
    return initial ? "/" : null;
  } catch {
    return initial ? "/" : null;
  }
}
