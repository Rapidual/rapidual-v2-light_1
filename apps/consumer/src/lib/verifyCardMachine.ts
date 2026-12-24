export const VERIFY_COPY = {
  success: "Card verified. We'll finish this charge.",
  pending: "Verifying your card…",
  still: "Still verifying your card. You can leave this screen.",
  server: "Couldn't reach the server, try again",
  canceled: "Verification was canceled. Your card still needs a check.",
  failed: "We couldn't verify this card. Try again.",
  network: "We couldn't confirm this charge. Check this order before you try again.",
  needsCard: "We couldn't open bank verification. Update the card instead.",
  unavailable: "Card verification needs the Rapidual app.",
} as const;

export type VerifyCardEvent =
  | { type: "start" }
  | { type: "authenticated" }
  | { type: "pending" }
  | { type: "canceled" }
  | { type: "failed"; message: string }
  | { type: "missing_secret" }
  | { type: "in_progress" }
  | { type: "temporary" }
  | { type: "moved" }
  | { type: "network" }
  | { type: "card_updated" }
  | { type: "card_update_failed"; message: string }
  | { type: "clear_notice" };

export interface VerifyCardState {
  busy: boolean;
  /** Hidden after a successful verification or card update, until the next load. */
  banner: "visible" | "hidden";
  message: string | null;
  toast: string | null;
}

export const idleVerifyState: VerifyCardState = {
  busy: false,
  banner: "visible",
  message: null,
  toast: null,
};

/** Banner state for laundry 3DS. Success hides the banner and sets a toast. */
export function reduceVerifyCard(state: VerifyCardState, event: VerifyCardEvent): VerifyCardState {
  switch (event.type) {
    case "start":
      return { busy: true, banner: state.banner, message: null, toast: null };
    case "authenticated":
    case "card_updated":
      return { busy: false, banner: "hidden", message: null, toast: VERIFY_COPY.success };
    case "pending":
    case "in_progress":
      return { busy: false, banner: "hidden", message: VERIFY_COPY.pending, toast: null };
    case "temporary":
      return { busy: false, banner: "visible", message: VERIFY_COPY.server, toast: null };
    case "moved":
      return { busy: false, banner: "hidden", message: null, toast: null };
    case "canceled":
      return { busy: false, banner: "visible", message: VERIFY_COPY.canceled, toast: null };
    case "failed":
      return {
        busy: false,
        banner: "visible",
        message: event.message.length > 0 ? event.message : VERIFY_COPY.failed,
        toast: null,
      };
    case "network":
      return { busy: false, banner: "visible", message: VERIFY_COPY.network, toast: null };
    case "missing_secret":
      return { busy: true, banner: "visible", message: null, toast: null };
    case "card_update_failed":
      return {
        busy: false,
        banner: "visible",
        message: event.message.length > 0 ? event.message : VERIFY_COPY.needsCard,
        toast: null,
      };
    case "clear_notice":
      return { ...state, busy: false, message: null, toast: null };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

export type SecretLookup =
  | { kind: "secret"; clientSecret: string }
  | { kind: "none" }
  | { kind: "network" }
  | { kind: "pending" }
  | { kind: "settled" }
  | { kind: "in_progress" }
  | { kind: "temporary" }
  | { kind: "moved" };

export type NextActionResult =
  | { ok: true; status: "succeeded" | "processing" }
  | { ok: false; reason: "canceled" | "failed" | "unavailable"; message: string };

export type LaundryVerifyResult =
  | { ok: true; message: string; pending?: boolean }
  | { ok: false; reason: "canceled" | "failed" | "network" | "needs_card" | "unavailable" | "moved"; message: string };

/**
 * Every laundry verification asks stripe-retry-laundry. The order row never
 * carries a client secret. A 200 whose code is authentication_required still
 * runs handleNextAction. No secret asks the caller to open the card sheet.
 */
export async function authenticateLaundryCharge(input: {
  orderId: string;
  lookupSecret: (orderId: string) => Promise<SecretLookup>;
  nextAction: (clientSecret: string) => Promise<NextActionResult>;
}): Promise<VerifyCardEvent> {
  const found = await input.lookupSecret(input.orderId);
  if (found.kind === "network") return { type: "network" };
  if (found.kind === "temporary") return { type: "temporary" };
  if (found.kind === "in_progress") return { type: "in_progress" };
  if (found.kind === "moved") return { type: "moved" };
  if (found.kind === "pending") return { type: "pending" };
  if (found.kind === "settled") return { type: "authenticated" };
  if (found.kind === "none") return { type: "missing_secret" };
  const next = await input.nextAction(found.clientSecret);
  if (next.ok) return { type: "authenticated" };
  if (next.reason === "canceled") return { type: "canceled" };
  if (next.reason === "unavailable") return { type: "failed", message: next.message || VERIFY_COPY.unavailable };
  return { type: "failed", message: next.message || VERIFY_COPY.failed };
}

export function verifyResultFromEvent(event: VerifyCardEvent): LaundryVerifyResult {
  switch (event.type) {
    case "authenticated":
    case "card_updated":
      return { ok: true, message: VERIFY_COPY.success };
    case "pending":
    case "in_progress":
      return { ok: true, message: VERIFY_COPY.pending, pending: true };
    case "temporary":
      return { ok: false, reason: "unavailable", message: VERIFY_COPY.server };
    case "moved":
      return { ok: false, reason: "moved", message: "" };
    case "canceled":
      return { ok: false, reason: "canceled", message: VERIFY_COPY.canceled };
    case "network":
      return { ok: false, reason: "network", message: VERIFY_COPY.network };
    case "missing_secret":
      return { ok: false, reason: "needs_card", message: VERIFY_COPY.needsCard };
    case "failed":
      return { ok: false, reason: "failed", message: event.message || VERIFY_COPY.failed };
    case "card_update_failed":
      return { ok: false, reason: "failed", message: event.message || VERIFY_COPY.needsCard };
    case "start":
    case "clear_notice":
      return { ok: false, reason: "failed", message: VERIFY_COPY.failed };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Retry returns HTTP 200 { code: "authentication_required", clientSecret }
 * for the same uncanceled PaymentIntent, including when ok is true.
 * A 200 that is actually paid does not use that code.
 */
export function secretFromRetryPayload(payload: unknown): SecretLookup {
  if (!isRecord(payload)) return { kind: "none" };
  const secret = typeof payload.clientSecret === "string" && payload.clientSecret.length > 0
    ? payload.clientSecret
    : null;
  if (payload.code === "authentication_required") {
    return secret ? { kind: "secret", clientSecret: secret } : { kind: "none" };
  }
  if (payload.pending === true) return { kind: "pending" };
  if (payload.ok === true) return { kind: "settled" };
  return { kind: "none" };
}

/**
 * 409 in progress stays on the hold. 409 "not waiting on a card" means the
 * order already moved on. 503 is a temporary miss. A 500 stays needs_card.
 */
export function classifyLaundryRetry(input: { status?: number; payload: unknown; message?: string }): SecretLookup {
  if (input.status === 503) return { kind: "temporary" };
  const body = isRecord(input.payload) ? input.payload : null;
  const message = body && typeof body.message === "string" ? body.message : input.message ?? "";
  if (input.status === 409 && /verification is already in progress/i.test(message)) return { kind: "in_progress" };
  if (input.status === 409 && /not waiting on a card/i.test(message)) return { kind: "moved" };
  return secretFromRetryPayload(input.payload);
}

async function readContextJson(error: unknown): Promise<unknown> {
  if (!isRecord(error) || !("context" in error)) return null;
  const context = error.context;
  if (!isRecord(context)) return null;
  const read = context.json;
  if (typeof read === "function") {
    try {
      return await (read as () => Promise<unknown>).call(context);
    } catch {
      return null;
    }
  }
  return context;
}

/** Prefer a parsed function body. Non-2xx responses often leave data null and the JSON on the error. */
export async function readInvokeJson(data: unknown, error: unknown): Promise<unknown> {
  if (isRecord(data) && (data.ok != null || typeof data.code === "string" || "clientSecret" in data || typeof data.message === "string")) {
    return data;
  }
  const fromError = await readContextJson(error);
  if (isRecord(fromError)) return fromError;
  return data ?? null;
}
