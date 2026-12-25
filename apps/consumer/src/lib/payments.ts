import Constants, { ExecutionEnvironment } from "expo-constants";
import { tipFailureCopy, type TipClientCode } from "@rapidual/utils";
import { handleCardNextAction } from "@/lib/cardAuthentication";
import {
  authenticateLaundryCharge,
  classifyLaundryRetry,
  readInvokeJson,
  verifyResultFromEvent,
  VERIFY_COPY,
  type LaundryVerifyResult,
} from "@/lib/verifyCardMachine";
import { applyPaymentSheetError, chargeCart, type CartChargeLine, type SheetError } from "./cartCharge";
import { commitPaidCheckout } from "./checkoutAttempt";
import { supabase } from "./supabase";
import { OFFLINE, saidWhy } from "./saidWhy";

export type { LaundryVerifyResult };

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

export interface PayResult {
  ok: boolean;
  message: string;
  code?: TipClientCode;
  amountCents?: number;
  /** Bank step is still processing. Not a verified charge. */
  pending?: boolean;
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
  pending?: boolean;
  title?: string;
  status?: string;
  jobId?: string;
  orderId?: string;
  feeCents?: number;
}

interface InvokeResult {
  data: FnBody | null;
  /** No Stripe key, or the function is not deployed. */
  missing: boolean;
  /** The device could not reach the function. Tips must not be treated as paid. */
  network: boolean;
  message: string;
  status?: number;
}

function backendMissing(error: { name?: string; context?: { status?: number } } | null, data: FnBody | null): boolean {
  if (data?.code === "not_configured") return true;
  if (!error) return false;
  if (error.name === "FunctionsFetchError" || error.name === "FunctionsRelayError") return true;
  return error.context?.status === 404;
}

function fnBodyFromRecord(value: unknown): FnBody | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const body: FnBody = {};
  if (typeof row.ok === "boolean") body.ok = row.ok;
  if (typeof row.code === "string") body.code = row.code;
  if (typeof row.message === "string") body.message = row.message;
  if (typeof row.clientSecret === "string" || row.clientSecret === null) body.clientSecret = row.clientSecret;
  if (typeof row.retailOrderId === "string") body.retailOrderId = row.retailOrderId;
  if (typeof row.setupIntent === "string") body.setupIntent = row.setupIntent;
  if (typeof row.setupIntentId === "string") body.setupIntentId = row.setupIntentId;
  if (typeof row.ephemeralKey === "string") body.ephemeralKey = row.ephemeralKey;
  if (typeof row.customer === "string") body.customer = row.customer;
  if (typeof row.amountCents === "number") body.amountCents = row.amountCents;
  if (typeof row.alreadyCharged === "boolean") body.alreadyCharged = row.alreadyCharged;
  if (typeof row.pending === "boolean") body.pending = row.pending;
  if (typeof row.title === "string") body.title = row.title;
  if (typeof row.status === "string") body.status = row.status;
  if (typeof row.jobId === "string") body.jobId = row.jobId;
  if (typeof row.feeCents === "number") body.feeCents = row.feeCents;
  return body;
}

async function invokeFunction(name: string, body: Record<string, unknown>): Promise<InvokeResult> {
  try {
    const { data, error } = await supabase.functions.invoke(name, { body });
    const parsed = await readInvokeJson(data, error);
    const payload = fnBodyFromRecord(parsed);
    const err = error as { name?: string; message?: string; context?: { status?: number } } | null;
    const status = typeof err?.context?.status === "number" ? err.context.status : undefined;
    const network = !!err && (err.name === "FunctionsFetchError" || err.name === "FunctionsRelayError");
    const message = payload?.message ?? (err ? "That didn't go through. Try again." : "");
    if (network) {
      return { data: payload, missing: true, network: true, status, message: payload?.message ?? "We couldn't reach payments." };
    }
    if (backendMissing(err, payload)) {
      return { data: payload, missing: true, network: false, status, message: payload?.message ?? "Payments aren't available right now. Try again in a minute." };
    }
    if (err) return { data: payload, missing: false, network: false, status, message };
    return { data: payload, missing: false, network: false, status, message };
  } catch {
    return { data: null, missing: true, network: true, message: "We couldn't reach payments." };
  }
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
    // Optional native module. Expo Go does not ship it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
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
    // eslint-disable-next-line @typescript-eslint/no-require-imports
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
    return { ok: false, message: saidWhy(e, "That card didn't save. Try again.") };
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

// ── Pick up now (a hold, not a charge) ────────────────────────
export interface PickupRequest {
  requestId: string;
  addressId: string;
  bags: number;
  seenCents: number;
  handoff: "in_person" | "leave_at_door";
  instructions: string;
  returnMode: "scheduled" | "on_demand";
}
export type PickupHold =
  | { ok: true; jobId: string }
  /** The job exists, but no money is held. It has to be let go before trying again. */
  | { ok: false; jobId: string | null; code: string | null; message: string };

const PICKUP_FAILED = "That didn't go through. Try again.";

/** Shows Stripe's sheet for a payment that only holds the money. */
async function holdOnSheet(pay: { clientSecret?: string | null; customer?: string; ephemeralKey?: string }): Promise<{ ok: true } | { ok: false; canceled: boolean; message: string | null }> {
  if (!pay.clientSecret || !pay.customer || !pay.ephemeralKey) return { ok: false, canceled: false, message: null };
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Stripe = require("@stripe/stripe-react-native");
    const init = await Stripe.initPaymentSheet({
      paymentIntentClientSecret: pay.clientSecret, customerId: pay.customer, customerEphemeralKeySecret: pay.ephemeralKey, merchantDisplayName: "Rapidual",
    });
    if (init.error) return { ok: false, canceled: false, message: null };
    const shown = await Stripe.presentPaymentSheet();
    if (shown.error) return { ok: false, canceled: sheetCanceled(shown.error), message: shown.error.message ?? null };
    return { ok: true };
  } catch {
    return { ok: false, canceled: false, message: null };
  }
}

/** Asks for a pickup and holds the price on a card. The search starts on the server once the money is held. */
export async function holdForPickup(input: PickupRequest): Promise<PickupHold> {
  if (isExpoGo) return { ok: false, jobId: null, code: "app", message: "This needs the Rapidual app." };
  const res = await invokeFunction("request-pickup", { action: "request", ...input });
  const jobId = res.data?.jobId ?? null;
  if (!res.data?.ok || !jobId) return { ok: false, jobId, code: res.data?.code ?? null, message: res.data?.message ?? PICKUP_FAILED };
  // A retry after the hold went through has nothing left to pay.
  if (!res.data.clientSecret) return { ok: true, jobId };
  const held = await holdOnSheet(res.data);
  if (!held.ok) return { ok: false, jobId, code: held.canceled ? "canceled" : null, message: held.canceled ? "No card was held. Tap Request when you're ready." : held.message ?? PICKUP_FAILED };
  // Stripe tells the server too. If this one is lost, the screen asks again.
  await confirmPickupHold(jobId);
  return { ok: true, jobId };
}

export async function confirmPickupHold(jobId: string): Promise<boolean> {
  const res = await invokeFunction("request-pickup", { action: "confirm", jobId });
  return res.data?.ok === true;
}

/** Sends the fee the customer agreed to. A higher fee comes back as `feeCents`, and nothing is canceled. */
export async function cancelPickup(jobId: string, agreedCents: number): Promise<{ ok: true; feeCents: number } | { ok: false; feeCents: number | null; message: string }> {
  const res = await invokeFunction("cancel-pickup", { jobId, agreedCents });
  if (res.data?.ok) return { ok: true, feeCents: res.data.feeCents ?? 0 };
  return { ok: false, feeCents: res.data?.feeCents ?? null, message: res.data?.message ?? "That didn't cancel. Try again." };
}

// ── Local stores (a hold, then a charge for what's coming) ────
export interface ShopRequest { requestId: string; addressId: string; items: { productId: string; qty: number; ifOut?: "refund" | "swap" }[]; seenCents: number; instructions: string }
export type ShopHold = { ok: true; orderId: string } | { ok: false; orderId: string | null; code: string | null; message: string };

/** Orders, and holds the total on a card. The stores hear about it on the server, once the money is held. */
export async function holdForShopOrder(input: ShopRequest): Promise<ShopHold> {
  if (isExpoGo) return { ok: false, orderId: null, code: "app", message: "This needs the Rapidual app." };
  const res = await invokeFunction("shop-checkout", { action: "order", ...input });
  const orderId = res.data?.orderId ?? null;
  if (!res.data?.ok || !orderId) return { ok: false, orderId, code: res.data?.code ?? null, message: res.data?.message ?? PICKUP_FAILED };
  if (!res.data.clientSecret) return { ok: true, orderId };
  const held = await holdOnSheet(res.data);
  if (!held.ok) return { ok: false, orderId, code: held.canceled ? "canceled" : null, message: held.canceled ? "Nothing was ordered. Your cart is still here." : held.message ?? PICKUP_FAILED };
  // Stripe tells the server too. If this one is lost, the order's screen asks again.
  await confirmShopHold(orderId);
  return { ok: true, orderId };
}

export async function confirmShopHold(orderId: string): Promise<boolean> {
  const res = await invokeFunction("shop-checkout", { action: "confirm", orderId });
  return res.data?.ok === true;
}

// ── Cart checkout (retail order rides the laundry route) ──────
export type { CartChargeLine };

interface PaymentSheetApi {
  initPaymentSheet: (params: { paymentIntentClientSecret: string; merchantDisplayName: string }) => Promise<{ error?: SheetError }>;
  presentPaymentSheet: () => Promise<{ error?: SheetError }>;
}

const CART_NEEDS_APP = "Checkout needs the Rapidual app.";

/** Server creates the retail order + PaymentIntent from catalog prices; webhook marks it paid. */
export async function presentCartPayment(
  items: CartChargeLine[],
): Promise<PayResult & { retailOrderId?: string; checkoutCode?: "route_invalid" }> {
  // Charging inserts a pending order, so check first that this app can take the payment.
  let Stripe: PaymentSheetApi;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const module = require("@stripe/stripe-react-native") as Partial<PaymentSheetApi>;
    if (isExpoGo || typeof module.initPaymentSheet !== "function" || typeof module.presentPaymentSheet !== "function") {
      return { ok: false, message: CART_NEEDS_APP };
    }
    Stripe = module as PaymentSheetApi;
  } catch {
    return { ok: false, message: CART_NEEDS_APP };
  }
  const res = await chargeCart(items);
  if (!res.ok) return { ok: false, message: res.message, retailOrderId: res.retailOrderId, checkoutCode: res.code };
  if (res.kind === "already_paid") return { ok: true, message: res.message, retailOrderId: res.retailOrderId };
  try {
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
async function lookupLaundrySecret(orderId: string) {
  const res = await invokeFunction("stripe-retry-laundry", { orderId });
  if (res.network || res.missing) return { kind: "network" as const };
  return classifyLaundryRetry({ status: res.status, payload: res.data, message: res.message });
}

/**
 * Bank step for a laundry charge in authentication_required.
 * The order row has no client secret. Every tap calls stripe-retry-laundry.
 * A 200 { code: "authentication_required", clientSecret } runs handleNextAction
 * on that same PaymentIntent.
 */
export async function verifyLaundryCard(input: { orderId: string }): Promise<LaundryVerifyResult> {
  const event = await authenticateLaundryCharge({
    orderId: input.orderId,
    lookupSecret: lookupLaundrySecret,
    nextAction: (clientSecret) => handleCardNextAction(clientSecret),
  });
  return verifyResultFromEvent(event);
}

/** Saves a new card, then retries the counted charge on that card. */
export async function fixUnpaidCharge(orderId: string): Promise<PayResult> {
  const saved = await presentSavePaymentMethod(orderId);
  if (!saved.ok) return saved;
  const verified = await verifyLaundryCardAfterUpdate(orderId);
  if (verified) return verified;
  return { ok: false, message: "The card was updated, but the charge still needs attention." };
}

/** cardUpdated retry uses the same 200 authentication_required contract. */
async function verifyLaundryCardAfterUpdate(orderId: string): Promise<PayResult | null> {
  const res = await invokeFunction("stripe-retry-laundry", { orderId, cardUpdated: true });
  if (res.network || res.missing) {
    return { ok: false, code: "network", message: "We couldn't confirm this charge. Check this order before you try again." };
  }
  const found = classifyLaundryRetry({ status: res.status, payload: res.data, message: res.message });
  if (found.kind === "secret") {
    const next = await handleCardNextAction(found.clientSecret);
    if (next.ok) return { ok: true, message: VERIFY_COPY.success };
    if (next.reason === "canceled") return { ok: false, message: VERIFY_COPY.canceled };
    return { ok: false, message: next.message || VERIFY_COPY.failed };
  }
  if (found.kind === "pending" || found.kind === "in_progress") {
    return { ok: true, message: VERIFY_COPY.pending, pending: true };
  }
  if (found.kind === "temporary") {
    return { ok: false, message: VERIFY_COPY.server };
  }
  if (found.kind === "moved") {
    return { ok: false, message: "This charge is no longer waiting on a card." };
  }
  if (found.kind === "settled") {
    return { ok: true, message: res.message || "Card updated. We'll retry this charge." };
  }
  return null;
}

export async function presentTipPayment(orderId: string, tipCents: number): Promise<PayResult> {
  if (tipCents < 50) return { ok: true, message: "No tip." };
  const res = await invokeFunction("stripe-charge-tip", { orderId, tipCents });
  if (res.network) return tipResult("network");
  if (res.missing || res.data?.code === "not_configured") {
    return { ok: false, code: "network", message: "Tips can't be charged right now. Try again later." };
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
  const next = await handleCardNextAction(clientSecret);
  if (!next.ok) return null;
  return { ok: true, amountCents, message: "Tip sent — 100% goes to your driver." };
}

// ── Saved cards (Stripe is the source of truth) ────────────────
export { listSavedCards } from "./savedCards";
export type { SavedCardsResult, StripeCard } from "./savedCards";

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
    return { ok: false, message: res.network ? OFFLINE : isExpoGo ? "Adding a card needs the Rapidual app." : "We can't add a card right now. Try again in a minute." };
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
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
    return { ok: false, message: saidWhy(e, "That card didn't save. Try again.") };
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
