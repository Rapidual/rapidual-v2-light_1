import { tipFailureCopy, type TipClientCode } from "@rapidual/utils";
import {
  authenticateLaundryCharge,
  classifyLaundryRetry,
  readInvokeJson,
  verifyResultFromEvent,
  VERIFY_COPY,
  type LaundryVerifyResult,
} from "@/lib/verifyCardMachine";
import type { CartChargeLine } from "./cartCharge";
import { supabase } from "./supabase";

export type { LaundryVerifyResult };

export interface PayResult {
  ok: boolean;
  message: string;
  code?: TipClientCode;
  amountCents?: number;
  pending?: boolean;
}

/** Web has no PaymentSheet. A card is saved only in the native SetupIntent flow. */
export async function saveKnownCard(_orderId: string, _paymentMethodId: string): Promise<PayResult> {
  return presentSavePaymentMethod(_orderId);
}

export async function presentSavePaymentMethod(_orderId?: string): Promise<PayResult> {
  return { ok: false, message: "Saving a card needs the Rapidual app. This pickup isn't booked." };
}

/** Web has no handleNextAction. Every tap still calls stripe-retry-laundry. */
export async function verifyLaundryCard(input: { orderId: string }): Promise<LaundryVerifyResult> {
  const event = await authenticateLaundryCharge({
    orderId: input.orderId,
    lookupSecret: async (orderId) => {
      try {
        const { data, error } = await supabase.functions.invoke("stripe-retry-laundry", { body: { orderId } });
        const err = error as { name?: string; message?: string; context?: { status?: number } } | null;
        if (err && (err.name === "FunctionsFetchError" || err.name === "FunctionsRelayError")) {
          return { kind: "network" };
        }
        const payload = await readInvokeJson(data, error);
        const message = payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string"
          ? payload.message
          : err?.message;
        return classifyLaundryRetry({ status: err?.context?.status, payload, message });
      } catch {
        return { kind: "network" };
      }
    },
    nextAction: async () => ({ ok: false, reason: "unavailable", message: VERIFY_COPY.unavailable }),
  });
  return verifyResultFromEvent(event);
}

export async function fixUnpaidCharge(orderId: string): Promise<PayResult> {
  try {
    const saved = await presentSavePaymentMethod(orderId);
    if (!saved.ok) return saved;
    const { data, error } = await supabase.functions.invoke("stripe-retry-laundry", { body: { orderId, cardUpdated: true } });
    const err = error as { name?: string; message?: string; context?: { status?: number } } | null;
    if (err && (err.name === "FunctionsFetchError" || err.name === "FunctionsRelayError")) {
      return { ok: false, message: "We couldn't confirm this charge. Check this order before you try again." };
    }
    const payload = await readInvokeJson(data, error);
    const message = payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string"
      ? payload.message
      : err?.message;
    const found = classifyLaundryRetry({ status: err?.context?.status, payload, message });
    if (found.kind === "pending" || found.kind === "in_progress") {
      return { ok: true, message: VERIFY_COPY.pending, pending: true };
    }
    if (found.kind === "temporary") return { ok: false, message: VERIFY_COPY.server };
    if (found.kind === "moved") return { ok: false, message: "This charge is no longer waiting on a card." };
    if (found.kind === "secret") return { ok: false, message: VERIFY_COPY.unavailable };
    if (found.kind === "settled") {
      const settled = payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string"
        ? payload.message
        : "Card updated. We'll retry this charge.";
      return { ok: true, message: settled };
    }
    return { ok: false, message: "The card was updated, but the charge still needs attention." };
  } catch {
    return { ok: false, message: "We couldn't confirm this charge. Check this order before you try again." };
  }
}

export async function presentBagPayment(_bags: number, orderId?: string): Promise<PayResult> {
  return presentSavePaymentMethod(orderId);
}

export type { CartChargeLine };

export async function presentCartPayment(
  items: CartChargeLine[],
): Promise<PayResult & { retailOrderId?: string; checkoutCode?: "route_invalid" }> {
  void items;
  return {
    ok: false,
    message: "Checkout needs the Rapidual app.",
  };
}

export async function presentTipPayment(orderId: string, tipCents: number): Promise<PayResult> {
  if (tipCents < 50) return { ok: true, message: "No tip." };
  try {
    const { data, error } = await supabase.functions.invoke("stripe-charge-tip", { body: { orderId, tipCents } });
    const payload = (data ?? null) as { ok?: boolean; code?: string; message?: string; amountCents?: number; alreadyCharged?: boolean } | null;
    if (error) {
      return { ok: false, code: "network", message: payload?.message || tipFailureCopy("network").message };
    }
    if (payload?.ok) {
      return {
        ok: true,
        code: payload.alreadyCharged ? "already_charged" : undefined,
        amountCents: payload.amountCents,
        message: payload.message || "Tip sent — 100% goes to your driver.",
      };
    }
    const code = payload?.code;
    if (code === "declined" || code === "authentication_required" || code === "network" || code === "no_card" || code === "not_delivered" || code === "unpaid" || code === "invalid" || code === "in_progress") {
      return { ok: false, code, message: tipFailureCopy(code).message };
    }
    return { ok: false, code: "network", message: payload?.message || tipFailureCopy("network").message };
  } catch {
    return { ok: false, code: "network", message: tipFailureCopy("network").message };
  }
}

export { listSavedCards } from "./savedCards";
export type { SavedCardsResult, StripeCard } from "./savedCards";

export async function presentAddCard(): Promise<PayResult> {
  await new Promise((r) => setTimeout(r, 300));
  return { ok: false, message: "Adding cards needs a dev build + Stripe backend." };
}

export async function detachCard(paymentMethodId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.functions.invoke("stripe-payment-methods", { body: { action: "detach", paymentMethodId } });
    return !error && (data as { ok: boolean })?.ok === true;
  } catch { return false; }
}

export async function setDefaultCard(paymentMethodId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.functions.invoke("stripe-payment-methods", { body: { action: "set_default", paymentMethodId } });
    return !error && (data as { ok: boolean })?.ok === true;
  } catch { return false; }
}

export type { PickupHold, PickupRequest, ShopHold, ShopRequest } from "./payments";

/** Web has no PaymentSheet, so nothing is ordered. */
export async function holdForShopOrder(): Promise<{ ok: false; orderId: null; code: string; message: string }> {
  return { ok: false, orderId: null, code: "app", message: "Ordering needs the Rapidual app. Nothing was ordered." };
}

export async function confirmShopHold(orderId: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke("shop-checkout", { body: { action: "confirm", orderId } });
  return !error && (data as { ok?: boolean } | null)?.ok === true;
}

/** Web has no PaymentSheet, so nothing is requested. */
export async function holdForPickup(): Promise<{ ok: false; jobId: null; code: string; message: string }> {
  return { ok: false, jobId: null, code: "app", message: "Holding a card needs the Rapidual app. Nothing was requested." };
}

export async function confirmPickupHold(jobId: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke("request-pickup", { body: { action: "confirm", jobId } });
  return !error && (data as { ok?: boolean } | null)?.ok === true;
}

export async function cancelPickup(jobId: string, agreedCents: number): Promise<{ ok: true; feeCents: number } | { ok: false; feeCents: number | null; message: string }> {
  const { data, error } = await supabase.functions.invoke("cancel-pickup", { body: { jobId, agreedCents } });
  const body = (await readInvokeJson(data, error)) as { ok?: boolean; feeCents?: number; message?: string } | null;
  if (body?.ok) return { ok: true, feeCents: body.feeCents ?? 0 };
  return { ok: false, feeCents: body?.feeCents ?? null, message: body?.message ?? "That didn't cancel. Try again." };
}
