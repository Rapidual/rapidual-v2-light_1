import { VERIFY_COPY, type NextActionResult } from "@/lib/verifyCardMachine";
import { STRIPE_RETURN } from "@/lib/cardSheet";
import { noAnswer, OFFLINE } from "@/lib/saidWhy";

interface NextActionError {
  code?: string;
  message?: string;
}

interface NextActionResponse {
  error?: NextActionError;
  paymentIntent?: { status?: string };
}

interface StripeNextAction {
  handleNextAction?: (clientSecret: string, returnURL?: string) => Promise<NextActionResponse>;
}

function actionCanceled(error: NextActionError | undefined): boolean {
  return error?.code === "Canceled" || /cancel/i.test(error?.message ?? "");
}

/**
 * Shared Stripe next-action step for a tip and a laundry charge.
 * Callers pass the PaymentIntent client secret. This does not create a charge.
 */
export async function handleCardNextAction(clientSecret: string): Promise<NextActionResult> {
  try {
    // Optional native module. Expo Go does not ship it, so this stays a require.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Stripe = require("@stripe/stripe-react-native") as StripeNextAction;
    if (typeof Stripe.handleNextAction !== "function") {
      return { ok: false, reason: "unavailable", message: VERIFY_COPY.unavailable };
    }
    const next = await Stripe.handleNextAction(clientSecret, STRIPE_RETURN);
    if (next.error) {
      if (actionCanceled(next.error)) {
        return { ok: false, reason: "canceled", message: VERIFY_COPY.canceled };
      }
      return { ok: false, reason: "failed", message: next.error.message || VERIFY_COPY.failed };
    }
    const status = next.paymentIntent?.status?.toLowerCase();
    if (status === "succeeded" || status === "processing") {
      return { ok: true, status };
    }
    return { ok: false, reason: "failed", message: "The bank didn't finish verifying this card." };
  } catch (e) {
    return { ok: false, reason: "failed", message: noAnswer(e) ? OFFLINE : VERIFY_COPY.failed };
  }
}
