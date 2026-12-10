import Constants, { ExecutionEnvironment } from "expo-constants";
import { supabase } from "./supabase";

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

export interface PayResult {
  ok: boolean;
  message: string;
}

interface FnBody {
  ok?: boolean;
  code?: string;
  message?: string;
  clientSecret?: string;
  retailOrderId?: string;
  setupIntent?: string;
  setupIntentId?: string;
  ephemeralKey?: string;
  customer?: string;
  amountCents?: number;
}

interface InvokeResult {
  data: FnBody | null;
  /** No Stripe key, or the function is not deployed. Callers may simulate. */
  missing: boolean;
  message: string;
}

function backendMissing(error: { name?: string; context?: { status?: number } } | null, data: FnBody | null): boolean {
  if (data?.code === "not_configured") return true;
  if (!error) return false;
  if (error.name === "FunctionsFetchError" || error.name === "FunctionsRelayError") return true;
  return error.context?.status === 404;
}

async function invokeFunction(name: string, body: Record<string, unknown>): Promise<InvokeResult> {
  try {
    const { data, error } = await supabase.functions.invoke(name, { body });
    const payload = (data ?? null) as FnBody | null;
    const err = error as { name?: string; message?: string; context?: { status?: number } } | null;
    if (backendMissing(err, payload)) {
      return { data: payload, missing: true, message: payload?.message ?? "Payments backend is not available." };
    }
    if (err) return { data: payload, missing: false, message: payload?.message ?? err.message ?? "Payment failed." };
    return { data: payload, missing: false, message: payload?.message ?? "" };
  } catch {
    return { data: null, missing: true, message: "Payments backend is not available." };
  }
}

function simulate(message: string): Promise<PayResult> {
  return new Promise((resolve) => {
    setTimeout(() => resolve({ ok: true, message }), 300);
  });
}

const CARD_UNAVAILABLE = "Couldn't save a card. This pickup isn't booked.";

function sheetCanceled(error: { code?: string; message?: string } | undefined): boolean {
  return error?.code === "Canceled" || /cancel/i.test(error?.message ?? "");
}

/**
 * Attach a card already saved on the customer to this order, using the existing
 * SetupIntent endpoints. Opens the PaymentSheet when the silent confirm fails.
 * Never reports success unless the server confirms the saved payment method.
 */
export async function saveKnownCard(orderId: string, paymentMethodId: string): Promise<PayResult> {
  const setup = await invokeFunction("stripe-setup-laundry", { orderId });
  if (setup.missing || isExpoGo) return { ok: false, message: CARD_UNAVAILABLE };
  const secret = setup.data?.setupIntent;
  const setupIntentId = setup.data?.setupIntentId;
  if (!secret || !setupIntentId) return presentSavePaymentMethod(orderId);
  try {
    const Stripe = require("@stripe/stripe-react-native") as {
      confirmSetupIntent: (
        clientSecret: string,
        params: { paymentMethodType: "Card"; paymentMethodData: { paymentMethodId: string } },
      ) => Promise<{ error?: { code?: string; message?: string } }>;
    };
    const confirmed = await Stripe.confirmSetupIntent(secret, {
      paymentMethodType: "Card",
      paymentMethodData: { paymentMethodId },
    });
    if (confirmed.error) {
      if (sheetCanceled(confirmed.error)) return { ok: false, message: "Card save was canceled." };
      return presentSavePaymentMethod(orderId);
    }
  } catch {
    return presentSavePaymentMethod(orderId);
  }
  const done = await invokeFunction("stripe-setup-laundry", { orderId, action: "confirm", setupIntentId });
  if (done.missing || !done.data?.ok) {
    return { ok: false, message: done.message || "Couldn't save the card for this pickup." };
  }
  return { ok: true, message: done.message || "Card saved. You'll be charged after we count the bags." };
}

/** SetupIntent + PaymentSheet. Success only after stripe-setup-laundry confirms the card. */
export async function presentSavePaymentMethod(orderId?: string): Promise<PayResult> {
  if (!orderId) return { ok: false, message: "Save the pickup before adding a card." };

  const setup = await invokeFunction("stripe-setup-laundry", { orderId });
  const setupIntent = setup.data?.setupIntent;
  const customerId = setup.data?.customer;
  const ephemeralKey = setup.data?.ephemeralKey;
  if (setup.missing || isExpoGo) return { ok: false, message: CARD_UNAVAILABLE };
  if (!setupIntent || !customerId || !ephemeralKey) {
    return { ok: false, message: setup.message || "Could not save a card for this pickup." };
  }

  try {
    const Stripe = require("@stripe/stripe-react-native");
    const init = await Stripe.initPaymentSheet({
      setupIntentClientSecret: setupIntent,
      customerId,
      customerEphemeralKeySecret: ephemeralKey,
      merchantDisplayName: "Rapidual",
    });
    if (init.error) {
      return { ok: false, message: sheetCanceled(init.error) ? "Card save was canceled." : init.error.message };
    }
    const res = await Stripe.presentPaymentSheet();
    if (res.error) {
      return { ok: false, message: sheetCanceled(res.error) ? "Card save was canceled." : res.error.message };
    }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not save card." };
  }

  const confirmed = await invokeFunction("stripe-setup-laundry", {
    orderId,
    action: "confirm",
    setupIntentId: setup.data?.setupIntentId,
  });
  if (confirmed.missing || !confirmed.data?.ok) {
    return { ok: false, message: confirmed.message || "Could not save the card for this pickup." };
  }
  return { ok: true, message: confirmed.message || "Card saved. You'll be charged after we count the bags." };
}

/**
 * @deprecated Scheduling no longer charges. Kept so older call sites save a card
 * instead of creating a PaymentIntent from a client bag count.
 */
export async function presentBagPayment(_bags: number, orderId?: string, _rush?: boolean): Promise<PayResult> {
  return presentSavePaymentMethod(orderId);
}

// ── Cart checkout (retail order rides the laundry route) ──────
export interface CartChargeLine {
  productId: string;
  retailerId: string;
  name: string;
  qty: number;
  /** Display-only. stripe-charge-cart prices the line from retail_products. */
  unitPriceCents: number;
}

/** Server creates the retail order + PaymentIntent from catalog prices; webhook marks it paid. */
export async function presentCartPayment(items: CartChargeLine[]): Promise<PayResult & { retailOrderId?: string }> {
  const res = await invokeFunction("stripe-charge-cart", { items });
  const clientSecret = res.data?.clientSecret ?? null;
  const retailOrderId = res.data?.retailOrderId;
  if (res.missing || isExpoGo) {
    await new Promise((r) => setTimeout(r, 400));
    return { ok: true, message: "Checkout simulated (needs a dev build + Stripe).", retailOrderId };
  }
  if (!clientSecret) return { ok: false, message: res.message || "Checkout failed.", retailOrderId };
  try {
    const Stripe = require("@stripe/stripe-react-native");
    const init = await Stripe.initPaymentSheet({ paymentIntentClientSecret: clientSecret, merchantDisplayName: "Rapidual" });
    if (init.error) return { ok: false, message: init.error.message };
    const presented = await Stripe.presentPaymentSheet();
    if (presented.error) return { ok: false, message: presented.error.message };
    return { ok: true, message: "Payment complete.", retailOrderId };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Payment failed." };
  }
}

// ── Tip after delivery ─────────────────────────────────────────
export async function presentTipPayment(orderId: string, tipCents: number): Promise<PayResult> {
  if (tipCents < 50) return { ok: true, message: "No tip." };
  const res = await invokeFunction("stripe-charge-tip", { orderId, tipCents });
  const clientSecret = res.data?.clientSecret ?? null;
  if (res.missing || isExpoGo) return simulate("Tip simulated (needs a dev build + Stripe).");
  if (!clientSecret) return { ok: false, message: res.message || "Tip failed." };
  try {
    const Stripe = require("@stripe/stripe-react-native");
    const init = await Stripe.initPaymentSheet({ paymentIntentClientSecret: clientSecret, merchantDisplayName: "Rapidual" });
    if (init.error) return { ok: false, message: init.error.message };
    const presented = await Stripe.presentPaymentSheet();
    if (presented.error) return { ok: false, message: presented.error.message };
    return { ok: true, message: "Tip sent — 100% goes to your driver." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Tip failed." };
  }
}

// ── Saved cards (Stripe is the source of truth) ────────────────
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

interface SetupSheetParams {
  setupIntent: string;
  ephemeralKey: string;
  customer: string;
}

/** Opens PaymentSheet in setup mode so the user can save a card securely. */
export async function presentAddCard(): Promise<PayResult> {
  const res = await invokeFunction("stripe-payment-methods", { action: "setup" });
  const setupIntent = res.data?.setupIntent;
  const customerId = res.data?.customer;
  const ephemeralKey = res.data?.ephemeralKey;
  const params: SetupSheetParams | null =
    setupIntent && customerId && ephemeralKey ? { setupIntent, customer: customerId, ephemeralKey } : null;

  if (isExpoGo || res.missing || !params) {
    await new Promise((r) => setTimeout(r, 300));
    return { ok: false, message: "Adding cards needs a dev build + Stripe backend." };
  }
  try {
    const Stripe = require("@stripe/stripe-react-native");
    const init = await Stripe.initPaymentSheet({
      setupIntentClientSecret: params.setupIntent,
      customerId: params.customer,
      customerEphemeralKeySecret: params.ephemeralKey,
      merchantDisplayName: "Rapidual",
    });
    if (init.error) return { ok: false, message: init.error.message };
    const presented = await Stripe.presentPaymentSheet();
    if (presented.error) return { ok: false, message: presented.error.message };
    return { ok: true, message: "Card saved." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not save card." };
  }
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
