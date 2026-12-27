import { Platform } from "react-native";
import { supabase } from "./supabase";

/** Apple Pay needs the merchant linked to the app in Apple's portal and a build that says so. Off until both. */
export const APPLE_PAY = process.env.EXPO_PUBLIC_APPLE_PAY === "1";
/** Someone waiting to pay doesn't wait for this. */
const PATIENCE_MS = 2_000;

/** The build can do it, and it's switched on for them. Anything else is no. */
async function applePayOn(): Promise<boolean> {
  if (!APPLE_PAY || Platform.OS !== "ios") return false;
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(supabase.rpc("apple_pay")).then(({ data, error }) => !error && data === true),
      new Promise<boolean>((done) => { late = setTimeout(() => done(false), PATIENCE_MS); }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(late);
  }
}

type Ready = { error?: { code?: string; message: string } };
/** Gets Stripe's sheet ready, with Apple Pay on it when that's on. If it won't open that way, it opens with cards alone. */
export async function openSheet(stripe: { initPaymentSheet: (params: object) => Promise<Ready> }, params: object): Promise<Ready> {
  if (await applePayOn()) {
    try {
      const ready = await stripe.initPaymentSheet({ ...params, applePay: { merchantCountryCode: "US" } });
      if (!ready.error) return ready;
    } catch {
      // A build without the merchant can throw instead. A card still works.
    }
  }
  return stripe.initPaymentSheet(params);
}
