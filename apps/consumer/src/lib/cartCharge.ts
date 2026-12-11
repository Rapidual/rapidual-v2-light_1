import {
  checkoutAttemptIdForCart,
  commitPaidCheckout,
  finishCheckoutAttempt,
  restoreCheckoutAttempt,
  type CheckoutAttemptLine,
} from "./checkoutAttempt";
import { supabase } from "./supabase";

export interface CartChargeLine extends CheckoutAttemptLine {
  retailerId: string;
  name: string;
}

export type CartChargeResult =
  | {
      ok: true;
      kind: "already_paid";
      message: string;
      retailOrderId?: string;
    }
  | {
      ok: true;
      kind: "needs_sheet";
      message: string;
      clientSecret: string;
      retailOrderId?: string;
      amountCents?: number;
    }
  | {
      ok: false;
      message: string;
      retailOrderId?: string;
      code?: "route_invalid";
    };

const NETWORK = "We couldn't reach payments. Nothing was charged. Try again.";
const CONFLICT = "That checkout was already used for a different cart. Review your cart and try again.";
const RESTART = "The payment was reset before it could finish. Try again. You have not been charged.";
const FAILED = "The payment didn't go through. Nothing was charged. Try again.";
const DECLINED = "Your card was declined. You have not been charged.";
const UNAVAILABLE = "Payments aren't available right now. Nothing was charged.";
const TRY_AGAIN = "Payments are busy right now. Try again. Nothing was charged.";
const ROUTE_INVALID = "That delivery route or window is no longer valid. Pick another time. Nothing was charged.";
const CHECKOUT_TIMED_OUT = "Your checkout timed out. Tap to try again.";
const DEFAULT_BACKOFF_MS = 500;
const DEFAULT_TIMEOUT_MS = 30_000;

let backoffMs = DEFAULT_BACKOFF_MS;
let timeoutMs = DEFAULT_TIMEOUT_MS;

export function setCheckoutBackoffForTests(ms: number): void {
  backoffMs = ms;
}

export function resetCheckoutBackoffForTests(): void {
  backoffMs = DEFAULT_BACKOFF_MS;
}

export function setCheckoutTimeoutForTests(ms: number): void {
  timeoutMs = ms;
}

export function resetCheckoutTimeoutForTests(): void {
  timeoutMs = DEFAULT_TIMEOUT_MS;
}

interface CartFunctionBody {
  ok?: boolean;
  code?: string;
  message?: string;
  clientSecret?: string | null;
  retailOrderId?: string;
  amountCents?: number;
}

interface CartFunctionError {
  name?: string;
  message?: string;
  context?: { status?: number; json?: () => Promise<unknown> };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readCartBody(value: unknown): CartFunctionBody | null {
  if (!isRecord(value)) return null;
  const clientSecret = value.clientSecret;
  return {
    ok: typeof value.ok === "boolean" ? value.ok : undefined,
    code: typeof value.code === "string" ? value.code : undefined,
    message: typeof value.message === "string" ? value.message : undefined,
    clientSecret: typeof clientSecret === "string" || clientSecret === null ? clientSecret : undefined,
    retailOrderId: typeof value.retailOrderId === "string" ? value.retailOrderId : undefined,
    amountCents: typeof value.amountCents === "number" ? value.amountCents : undefined,
  };
}

function scrubCustomerText(message: string | undefined): string | undefined {
  if (!message) return undefined;
  if (/edge function returned a non-2xx|functionshttperror|no such |idempotency|resource_missing|_secret_/i.test(message)) {
    return undefined;
  }
  return message;
}

async function bodyFrom(data: unknown, error: CartFunctionError | null): Promise<CartFunctionBody | null> {
  const direct = readCartBody(data);
  const parsed = direct ?? await readResponseBody(error?.context);
  if (!parsed) return null;
  return { ...parsed, message: scrubCustomerText(parsed.message) };
}

/** FunctionsHttpError.context is the Fetch Response. supabase-js leaves data null on every non-2xx. */
async function readResponseBody(context: CartFunctionError["context"]): Promise<CartFunctionBody | null> {
  const read = context?.json;
  if (!context || typeof read !== "function") return null;
  try {
    return readCartBody(await read.call(context));
  } catch {
    return null;
  }
}

function failed(message: string, retailOrderId?: string, code?: "route_invalid"): CartChargeResult {
  return { ok: false, message, retailOrderId, code };
}

interface CartInvoke {
  status?: number;
  body: CartFunctionBody | null;
  network: boolean;
  errored: boolean;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function invokeCart(items: readonly CartChargeLine[], checkoutAttemptId: string): Promise<CartInvoke> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CartInvoke>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ body: null, network: true, errored: true });
    }, timeoutMs);
  });
  const work = (async (): Promise<CartInvoke> => {
    try {
      const invoked = await supabase.functions.invoke("stripe-charge-cart", {
        body: { items, checkoutAttemptId },
        headers: { "Idempotency-Key": checkoutAttemptId },
        signal: controller.signal,
      });
      const error = (invoked.error ?? null) as CartFunctionError | null;
      const body = await bodyFrom(invoked.data, error);
      const network = error?.name === "FunctionsFetchError" || error?.name === "FunctionsRelayError" || controller.signal.aborted;
      return { status: error?.context?.status, body, network, errored: error !== null };
    } catch {
      return { body: null, network: true, errored: true };
    }
  })();
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function outcomeFrom(invoked: CartInvoke): CartChargeResult {
  const body = invoked.body;
  const status = invoked.status;
  const retailOrderId = body?.retailOrderId;

  if (invoked.network) return failed(NETWORK, retailOrderId);

  if (body?.code === "already_paid") {
    return { ok: true, kind: "already_paid", message: "Payment complete.", retailOrderId };
  }

  if (body?.code === "checkout_conflict") {
    finishCheckoutAttempt();
    return failed(CONFLICT, retailOrderId);
  }

  if (body?.code === "route_invalid") {
    finishCheckoutAttempt();
    return failed(ROUTE_INVALID, retailOrderId, "route_invalid");
  }

  if (body?.code === "declined" || body?.code === "card_declined") {
    finishCheckoutAttempt();
    return failed(DECLINED, retailOrderId);
  }

  const clientSecret = body?.clientSecret;
  if (body?.ok === true && typeof clientSecret === "string" && clientSecret.length > 0 && !invoked.errored) {
    return {
      ok: true,
      kind: "needs_sheet",
      message: "Payment complete.",
      clientSecret,
      retailOrderId,
      amountCents: body.amountCents,
    };
  }

  if (body?.code === "idempotency_key_invalid") {
    finishCheckoutAttempt();
    return failed("Checkout couldn't start. Try again.", retailOrderId);
  }

  if (status === 404 || body?.code === "not_configured") return failed(UNAVAILABLE, retailOrderId);
  if (status === 503) return failed(TRY_AGAIN, retailOrderId);
  if (status === 409 && body?.code === "checkout_restart") {
    finishCheckoutAttempt();
    return failed(CHECKOUT_TIMED_OUT, retailOrderId);
  }
  if (body?.code === "checkout_restart" || status === 500) return failed(body?.code === "checkout_restart" ? RESTART : FAILED, retailOrderId);
  if (invoked.errored || !clientSecret) return failed(FAILED, retailOrderId);
  return failed(FAILED, retailOrderId);
}

async function settle(invoked: CartInvoke): Promise<CartChargeResult> {
  const result = outcomeFrom(invoked);
  if (result.ok && result.kind === "already_paid") await commitPaidCheckout();
  return result;
}

export async function chargeCart(items: readonly CartChargeLine[]): Promise<CartChargeResult> {
  await restoreCheckoutAttempt();
  const firstId = checkoutAttemptIdForCart(items);
  const first = await invokeCart(items, firstId);
  if (first.status === 503) {
    await delay(backoffMs);
    const second = await invokeCart(items, checkoutAttemptIdForCart(items));
    if (second.status === 503) return failed(TRY_AGAIN, second.body?.retailOrderId);
    return settle(second);
  }
  return settle(first);
}

const SHEET_CANCELED = "Payment canceled. You have not been charged.";
const SHEET_TIMEOUT = "The payment didn't finish. Try again. You have not been charged.";

export interface SheetError {
  code?: string;
  message?: string;
  stripeErrorCode?: string;
  declineCode?: string;
}

function isCardDecline(error: SheetError | undefined): boolean {
  const stripeCode = (error?.stripeErrorCode ?? "").toLowerCase();
  const decline = (error?.declineCode ?? "").toLowerCase();
  const message = (error?.message ?? "").toLowerCase();
  if (stripeCode === "card_declined" || decline.length > 0) return true;
  return message.includes("declin") || message.includes("insufficient funds");
}

/** Copy only. A sheet error never retires the attempt; a 409 checkout_restart does. */
export function isServerCanceledPaymentIntent(error: SheetError | undefined): boolean {
  if (error?.code === "Canceled" || isCardDecline(error)) return false;
  const stripeCode = (error?.stripeErrorCode ?? "").toLowerCase();
  const message = (error?.message ?? "").toLowerCase();
  if (message.includes("status of succeeded") || message.includes("status of processing")) return false;
  if (stripeCode === "payment_intent_unexpected_state") return true;
  return message.includes("status of canceled") || message.includes("status of cancelled");
}

export function paymentSheetFailure(error: SheetError | undefined): string {
  if (isCardDecline(error)) return DECLINED;
  if (isServerCanceledPaymentIntent(error)) return CHECKOUT_TIMED_OUT;
  if (error?.code === "Canceled") return SHEET_CANCELED;
  if (error?.code === "Timeout") return SHEET_TIMEOUT;
  return FAILED;
}

/** Never retires the attempt. The next Pay reuses the id and the server decides. */
export function applyPaymentSheetError(error: SheetError | undefined): { message: string; finished: boolean } {
  return { message: paymentSheetFailure(error), finished: false };
}
