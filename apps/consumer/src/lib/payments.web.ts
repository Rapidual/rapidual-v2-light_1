import { tipFailureCopy, type TipClientCode } from "@rapidual/utils";
import type { CartChargeLine } from "./cartCharge";
import { supabase } from "./supabase";

export interface PayResult {
  ok: boolean;
  message: string;
  code?: TipClientCode;
  amountCents?: number;
}

/** Web has no PaymentSheet. A card is saved only in the native SetupIntent flow. */
export async function saveKnownCard(_orderId: string, _paymentMethodId: string): Promise<PayResult> {
  return presentSavePaymentMethod(_orderId);
}

export async function presentSavePaymentMethod(_orderId?: string): Promise<PayResult> {
  return { ok: false, message: "Saving a card needs the Rapidual app. This pickup isn't booked." };
}

export async function fixUnpaidCharge(orderId: string): Promise<PayResult> {
  try {
    const saved = await presentSavePaymentMethod(orderId);
    if (!saved.ok) return saved;
    const { data, error } = await supabase.functions.invoke("stripe-retry-laundry", { body: { orderId, cardUpdated: true } });
    if (error) return { ok: false, message: "We couldn't reach payments. Nothing else was charged." };
    const payload = data as { ok?: boolean; message?: string } | null;
    return { ok: payload?.ok === true, message: payload?.message || "Card updated. We'll retry this charge." };
  } catch {
    return { ok: false, message: "We couldn't reach payments. Nothing else was charged." };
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
    message: "Finish this payment in the Rapidual app. You have not been charged.",
  };
}

export async function presentTipPayment(orderId: string, tipCents: number): Promise<PayResult> {
  if (tipCents < 50) return { ok: true, message: "No tip." };
  try {
    const { data, error } = await supabase.functions.invoke("stripe-charge-tip", { body: { orderId, tipCents } });
    const payload = (data ?? null) as { ok?: boolean; code?: string; message?: string; amountCents?: number; alreadyCharged?: boolean } | null;
    if (error) {
      const raw = payload?.message?.trim() ?? "";
      const unsafe = !raw || /edge function returned a non-2xx|no such |idempotency|resource_missing|_secret_/i.test(raw);
      return { ok: false, code: "network", message: unsafe ? tipFailureCopy("network").message : raw };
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
    const raw = payload?.message?.trim() ?? "";
    const unsafe = !raw || /edge function returned a non-2xx|no such |idempotency|resource_missing|_secret_/i.test(raw);
    return { ok: false, code: "network", message: unsafe ? tipFailureCopy("network").message : raw };
  } catch {
    return { ok: false, code: "network", message: tipFailureCopy("network").message };
  }
}

export interface StripeCard { id: string; brand: string; last4: string; exp: string; isDefault: boolean }

export async function listSavedCards(): Promise<StripeCard[] | null> {
  try {
    const { data, error } = await supabase.functions.invoke("stripe-payment-methods", { body: { action: "list" } });
    if (error) return null;
    const out = data as { ok: boolean; cards?: StripeCard[] };
    return out.ok ? (out.cards ?? []) : null;
  } catch {
    return null;
  }
}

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
