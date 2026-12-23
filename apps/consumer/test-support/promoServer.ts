import { answerPromo, laundryOffers } from "../../../packages/utils/src/edge/laundryQuote";
import { supabase } from "@/lib/supabase";

/** Answers quote-laundry with the code the edge function runs, so tests see real server prices. */
export function servePromos(laundryOrders = 0): jest.Mock {
  const invoke = supabase.functions.invoke as unknown as jest.Mock;
  invoke.mockImplementation(async (name: string, options?: { body?: { action?: string; promoCode?: unknown } }) => {
    if (name !== "quote-laundry") return { data: null, error: null };
    if (options?.body?.action === "offers") return { data: { ok: true, offers: laundryOffers(laundryOrders) }, error: null };
    return { data: answerPromo(options?.body?.promoCode), error: null };
  });
  return invoke;
}
