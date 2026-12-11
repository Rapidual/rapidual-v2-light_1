import Constants, { ExecutionEnvironment } from "expo-constants";
import { tipFailureCopy, type TipClientCode } from "@rapidual/utils";
import { applyPaymentSheetError, chargeCart, type CartChargeLine, type SheetError } from "./cartCharge";
import { commitPaidCheckout } from "./checkoutAttempt";
import { supabase } from "./supabase";

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

export interface PayResult {
  ok: boolean;
  message: string;
  code?: TipClientCode;
  amountCents?: number;
}

interface FnBody {
  ok?: boolean;
  code?: string;
  message?: string;
  clientSecret?: string | null;
  retailOrderId?: string;
  setupIntent?: string;
  setupIntentId?: string;
  ephemeralKey?: string;
  customer?: string;
  amountCents?: number;
  alreadyCharged?: boolean;
  title?: string;
}

interface InvokeResult {
  data: FnBody | null;
  /** No Stripe key, or the function is not deployed. */
  missing: boolean;
  /** The device could not reach the function. Tips must not be treated as paid. */
  network: boolean;
  message: string;
}

interface FunctionErrorContext {
  status?: number;
  json?: () => Promise<unknown>;
}

interface FunctionError {
  name?: string;
  message?: string;
  context?: FunctionErrorContext;
}

const PAYMENT_FAILED = "Payment didn't go through. Nothing was charged.";

/** Never show the supabase-js transport string or a raw Stripe API error. */
function customerSafePaymentCopy(message: string | undefined, fallback: string): string {
  const text = message?.trim() ?? "";
  if (!text) return fallback;
  if (/edge function returned a non-2xx|functionshttperror|no such |idempotency|resource_missing|sk_live|sk_test|rk_live|rk_test|_secret_/i.test(text)) {
    return fallback;
  }
  return text;
}

/** `FunctionsHttpError.context` is the Fetch Response. `data` is null on every non-2xx. */
async function bodyFromContext(context: FunctionErrorContext | undefined): Promise<FnBody | null> {
  const read = context?.json;
  if (!context || typeof read !== "function") return null;
  try {
    const parsed = await read.call(context);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as FnBody;
  } catch {
    return null;
  }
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
    const err = (error ?? null) as FunctionError | null;
    const fromContext = data == null ? await bodyFromContext(err?.context) : null;
    const payload = ((data ?? fromContext) ?? null) as FnBody | null;
    const network = !!err && (err.name === "FunctionsFetchError" || err.name === "FunctionsRelayError");
    if (network) {
      return { data: payload, missing: true, network: true, message: "We couldn't reach payments." };
    }
    if (backendMissing(err, payload)) {
      return {
        data: payload,
        missing: true,
        network: false,
        message: customerSafePaymentCopy(payload?.message, "Payments backend is not available."),
      };
    }
    if (err || payload?.ok === false) {
      return { data: payload, missing: false, network: false, message: customerSafePaymentCopy(payload?.message, PAYMENT_FAILED) };
    }
    return { data: payload, missing: false, network: false, message: customerSafePaymentCopy(payload?.message, "") };
  } catch {
    return { data: null, missing: true, network: true, message: "We couldn't reach payments." };
  }
}

const CARD_UNAVAILABLE = "Couldn't save a card. This pickup isn't booked.";

function sheetCanceled(error: { code?: string; message?: string } | undefined): boolean {
  return error?.code === "Canceled" || /cancel/i.test(error?.message ?? "");
}

function sheetCustomerMessage(
  error: { code?: string; message?: string } | undefined,
  canceled: string,
  fallback: string,
): string {
  if (sheetCanceled(error)) return canceled;
  return customerSafePaymentCopy(error?.message, fallback);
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
      return { ok: false, message: sheetCustomerMessage(init.error, "Card save was canceled.", "Could not save a card for this pickup.") };
    }
    const res = await Stripe.presentPaymentSheet();
    if (res.error) {
      return { ok: false, message: sheetCustomerMessage(res.error, "Card save was canceled.", "Could not save a card for this pickup.") };
    }
  } catch (e) {
    return { ok: false, message: customerSafePaymentCopy(e instanceof Error ? e.message : undefined, "Could not save card.") };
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
export async function presentBagPayment(_bags: number, orderId?: string): Promise<PayResult> {
  return presentSavePaymentMethod(orderId);
}

// ── Cart checkout (retail order rides the laundry route) ──────
export type { CartChargeLine };

interface PaymentSheetApi {
  initPaymentSheet: (params: { paymentIntentClientSecret: string; merchantDisplayName: string }) => Promise<{ error?: SheetError }>;
  presentPaymentSheet: () => Promise<{ error?: SheetError }>;
}

const SHEET_UNAVAILABLE = "Checkout needs the Rapidual app. Nothing was charged.";

/** Expo Go and any build without PaymentSheet must not call stripe-charge-cart. That call inserts a pending order. */
function cartPaymentSheetReady(): boolean {
  if (isExpoGo) return false;
  try {
    const Stripe = require("@stripe/stripe-react-native") as Partial<PaymentSheetApi>;
    return typeof Stripe.initPaymentSheet === "function" && typeof Stripe.presentPaymentSheet === "function";
  } catch {
    return false;
  }
}

/** Server creates the retail order + PaymentIntent from catalog prices; webhook marks it paid. */
export async function presentCartPayment(
  items: CartChargeLine[],
): Promise<PayResult & { retailOrderId?: string; checkoutCode?: "route_invalid" }> {
  if (!cartPaymentSheetReady()) return { ok: false, message: SHEET_UNAVAILABLE };
  const res = await chargeCart(items);
  if (!res.ok) return { ok: false, message: res.message, retailOrderId: res.retailOrderId, checkoutCode: res.code };
  if (res.kind === "already_paid") return { ok: true, message: res.message, retailOrderId: res.retailOrderId };

  try {
    const Stripe = require("@stripe/stripe-react-native") as Partial<PaymentSheetApi>;
    if (typeof Stripe.initPaymentSheet !== "function" || typeof Stripe.presentPaymentSheet !== "function") {
      return { ok: false, message: SHEET_UNAVAILABLE, retailOrderId: res.retailOrderId };
    }
    const init = await Stripe.initPaymentSheet({ paymentIntentClientSecret: res.clientSecret, merchantDisplayName: "Rapidual" });
    if (init.error) {
      return { ok: false, message: applyPaymentSheetError(init.error).message, retailOrderId: res.retailOrderId };
    }
    const presented = await Stripe.presentPaymentSheet();
    if (presented.error) {
      return { ok: false, message: applyPaymentSheetError(presented.error).message, retailOrderId: res.retailOrderId };
    }
    await commitPaidCheckout();
    return { ok: true, message: "Payment complete.", amountCents: res.amountCents, retailOrderId: res.retailOrderId };
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    return { ok: false, message: applyPaymentSheetError({ message }).message, retailOrderId: res.retailOrderId };
  }
}

// ── Tip after delivery (off-session on the saved card) ─────────
/** Saves a new card, then retries the counted charge on that card. */
export async function fixUnpaidCharge(orderId: string): Promise<PayResult> {
  const saved = await presentSavePaymentMethod(orderId);
  if (!saved.ok) return saved;
  const res = await invokeFunction("stripe-retry-laundry", { orderId, cardUpdated: true });
  if (res.network) return { ok: false, code: "network", message: "We couldn't reach payments. Nothing else was charged." };
  if (res.data?.ok) return { ok: true, message: res.message || "Card updated. We'll retry this charge." };
  return { ok: false, message: res.message || "The card was updated, but the charge still needs attention." };
}

export async function presentTipPayment(orderId: string, tipCents: number): Promise<PayResult> {
  if (tipCents < 50) return { ok: true, message: "No tip." };
  const res = await invokeFunction("stripe-charge-tip", { orderId, tipCents });
  if (res.network) return tipResult("network");
  if (res.missing || res.data?.code === "not_configured") {
    return { ok: false, code: "network", message: "Tips can't be charged right now. Nothing was charged." };
  }

  const code = res.data?.code;
  const amountCents = res.data?.amountCents;
  if (res.data?.ok && (code === "already_charged" || res.data.alreadyCharged)) {
    return {
      ok: true,
      code: "already_charged",
      amountCents,
      message: tipFailureCopy("already_charged").message,
    };
  }
  if (res.data?.ok) {
    return { ok: true, amountCents, message: res.message || "Tip sent — 100% goes to your driver." };
  }
  if (code === "authentication_required") {
    const clientSecret = res.data?.clientSecret;
    if (clientSecret && !isExpoGo) {
      const finished = await completeTipAuthentication(clientSecret, amountCents);
      if (finished) return finished;
    }
    return tipResult("authentication_required", amountCents);
  }
  if (isTipCode(code)) return tipResult(code, amountCents);
  if (res.network) return tipResult("network");
  return { ok: false, code: "network", message: res.message || tipFailureCopy("network").message };
}

function isTipCode(code: string | undefined): code is TipClientCode {
  return code === "declined" || code === "authentication_required" || code === "network"
    || code === "no_card" || code === "not_delivered" || code === "unpaid"
    || code === "invalid" || code === "in_progress" || code === "already_charged";
}

function tipResult(code: TipClientCode, amountCents?: number): PayResult {
  return { ok: false, code, amountCents, message: tipFailureCopy(code).message };
}

async function completeTipAuthentication(clientSecret: string, amountCents?: number): Promise<PayResult | null> {
  try {
    const Stripe = require("@stripe/stripe-react-native") as {
      handleNextAction?: (secret: string) => Promise<{
        error?: { message?: string };
        paymentIntent?: { status?: string };
      }>;
    };
    if (typeof Stripe.handleNextAction !== "function") return null;
    const next = await Stripe.handleNextAction(clientSecret);
    if (next.error) return null;
    const status = next.paymentIntent?.status?.toLowerCase();
    if (status === "succeeded" || status === "processing") {
      return { ok: true, amountCents, message: "Tip sent — 100% goes to your driver." };
    }
    return null;
  } catch {
    return null;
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
    if (init.error) return { ok: false, message: sheetCustomerMessage(init.error, "Card save was canceled.", "Could not save card.") };
    const presented = await Stripe.presentPaymentSheet();
    if (presented.error) return { ok: false, message: sheetCustomerMessage(presented.error, "Card save was canceled.", "Could not save card.") };
    return { ok: true, message: "Card saved." };
  } catch (e) {
    return { ok: false, message: customerSafePaymentCopy(e instanceof Error ? e.message : undefined, "Could not save card.") };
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
