/**
 * Account-deletion order and retry rules.
 *
 * Free of Deno and Node imports so the delete-account edge function and Vitest
 * can both load it. The edge function checks the caller's JWT, then calls
 * `runAccountDeletion`. The user id always comes from that JWT.
 *
 * Order (PD-11): checks, mark deletion_pending, Storage API files, anonymize
 * in one transaction, delete the Stripe customer, then delete the auth user
 * last. The Stripe customer id is read before anonymize and kept on a
 * server-only row so a retry can still delete it. A failure stops there and
 * leaves the login in place. A missing Stripe customer is success. The
 * edge function revokes Sign in with Apple inside the anonymize step.
 */

/** Product copy. Do not reword. The database function returns this same sentence. */
export const ACTIVE_ORDER_MESSAGE = "We'll finish returning your bags first";

export const DELETE_ERROR_TITLE = "We couldn't delete your account";

export const DELETE_ERROR_BODY = "Nothing was deleted…";

/** What's in the way. Store orders, holds, and routes have no bags of theirs with us. */
export type DeletionBlock = "washhq" | "booked" | "moving" | "store" | "now" | "hold" | "driving";
/** The card's first line. The product copy, unless it wouldn't be true. */
export const activeDeletionTitle = (where: DeletionBlock = "washhq"): string => (where === "driving" ? "Finish your route first" : where === "hold" ? "A payment is still open" : ACTIVE_ORDER_MESSAGE);

/**
 * What the active-order card says. The first line is the product copy. It's used only
 * when WashHQ has the bags and there's a return day, because otherwise it isn't true.
 */
export function activeDeletionBody(bags: number, dateLabel: string | null, where: DeletionBlock = "washhq"): string {
  const n = Math.max(0, Math.floor(bags));
  const count = `${n} ${n === 1 ? "bag" : "bags"}`;
  if (where === "driving") return "You're on the way to a stop, or you have someone's bags. Finish it, or call us to hand it over. Then you can delete your account.";
  if (where === "hold") return "Your bank is still holding money for a pickup. It clears by itself. Try again in a few minutes.";
  if (where === "now") return "You have a pickup in progress. Cancel it, or delete your account after your bags come home.";
  if (where === "store") return "A store order is still on its way. You can delete your account after it's delivered.";
  if (where === "booked") return `You have a pickup booked${dateLabel ? ` for ${dateLabel}` : ""}. Cancel it, or delete your account after your bags come home.`;
  if (where === "washhq" && dateLabel) return `${count} ${n === 1 ? "is" : "are"} at WashHQ and ${n === 1 ? "comes" : "come"} back ${dateLabel}. You can delete your account after ${n === 1 ? "it's" : "they're"} delivered.`;
  return `We have ${count} of yours. You can delete your account after ${n === 1 ? "it's" : "they're"} delivered.`;
}

/** Active means any status except delivered or canceled. */
export function orderIsActive(stageOrStatus: string): boolean {
  return stageOrStatus !== "delivered" && stageOrStatus !== "canceled";
}

export const ACTIVE_ORDER_CODE = "order_active";

/** Bookings and PaymentSheet setup are refused while this is set. */
export const DELETION_PENDING_MESSAGE = "This account is being deleted.";

export const OPEN_PAYMENT_MESSAGE = "A payment is still open. You can delete your account after it finishes.";

export const OPEN_PAYMENT_CODE = "payment_open";

export const STORAGE_REMOVE_FAILED_MESSAGE =
  "Photos could not be deleted. The login is still here. Try again.";

export const CONFIRM_PHRASE = "DELETE";

export const CONFIRM_MESSAGE = 'Send { confirm: "DELETE" }';

export const STRIPE_RETRY_MESSAGE =
  "Stripe could not delete the customer. Nothing else was changed. Try again.";

export const STRIPE_RETRY_AFTER_PENDING_MESSAGE =
  "Account deletion has started, so new bookings are turned off. The payment profile is still here. Try again.";

export const PENDING_MARK_FAILED_MESSAGE =
  "Could not start account deletion. Nothing was deleted. Try again.";

export const STRIPE_UNCONFIGURED_MESSAGE =
  "Payments are not configured, so the account was not deleted. Try again later.";

export const STRIPE_LIST_FAILED_MESSAGE =
  "Could not check pending charges. Nothing was deleted. Try again.";

export const SESSION_FAILED_MESSAGE =
  "Could not verify your session. Nothing was deleted. Try again.";

export const BLOCK_CHECK_FAILED_MESSAGE =
  "Could not check open orders. Nothing was deleted. Try again.";

export const PROFILE_CHECK_FAILED_MESSAGE =
  "Could not check the payment profile. Nothing was deleted. Try again.";

export const ANONYMIZE_FAILED_AFTER_STRIPE_MESSAGE =
  "The Stripe customer was removed, but the account is still here. Try again.";

export const ANONYMIZE_FAILED_MESSAGE =
  "The account could not be deleted. New bookings are turned off. Try again.";

export const AUTH_DELETE_FAILED_MESSAGE =
  "Personal data was removed, but sign-in is still active. Try again to finish deleting the account.";

/** PaymentIntents that still represent money in flight or an uncaptured authorization. */
export const OPEN_PAYMENT_INTENT_STATUSES = [
  "requires_capture",
  "processing",
  "requires_action",
  "requires_confirmation",
] as const;

export type OpenPaymentIntentStatus = (typeof OPEN_PAYMENT_INTENT_STATUSES)[number];

export type AppleSkipReason = "secret_not_configured" | "no_refresh_token" | "revoke_failed";

export type AppleRevokePlan =
  | { action: "skip"; reason: "not_apple" | AppleSkipReason }
  | { action: "revoke" };

export interface StripeCustomerDeleteError {
  statusCode?: number;
  code?: string;
}

export type StripeCustomerDeleteResult = "deleted" | "already_gone" | "error";

export type AuthUserDeleteResult = "deleted" | "already_gone" | "error";

export type MarkDeletionPendingResult = "marked" | "blocked" | "error";

export type AnonymizeResult = { ok: true } | { ok: false; blocked: true; message: string };

export interface AppleIdentity {
  provider?: string;
  providers?: string[];
  identityProviders?: string[];
}

export interface StorageBucket {
  remove: (paths: string[]) => Promise<{ error: { message: string } | null }>;
}

export interface StorageClient {
  from: (bucket: string) => StorageBucket;
}

export interface StoredPhoto {
  bucket: string;
  path: string;
}

/**
 * Deletes files through the Storage API. A SQL delete of storage.objects
 * leaves the bytes in the bucket. Missing files are ignored so a retry is safe.
 * Errors are returned to the caller to log; they are not meant for the client.
 */
export async function removeStoredPhotos(storage: StorageClient, files: readonly StoredPhoto[]): Promise<string[]> {
  const byBucket = new Map<string, string[]>();
  for (const file of files) {
    if (!file.bucket || !file.path) continue;
    const paths = byBucket.get(file.bucket) ?? [];
    if (!paths.includes(file.path)) paths.push(file.path);
    byBucket.set(file.bucket, paths);
  }
  const failures: string[] = [];
  for (const [bucket, paths] of byBucket) {
    if (paths.length === 0) continue;
    const { error } = await storage.from(bucket).remove(paths);
    if (error && !/not found|does not exist/i.test(error.message)) failures.push(error.message);
  }
  return failures;
}

export interface AccountDeletionIO {
  getUser(): Promise<{ id: string } | null>;
  /** Non-null when deletion must wait. The API still shows `ACTIVE_ORDER_MESSAGE`. */
  blockReason(userId: string): Promise<string | null>;
  /** Idempotent. Runs after the checks and before any file or Stripe delete. */
  markDeletionPending(userId: string): Promise<MarkDeletionPendingResult>;
  /** Storage API only. Throws when a file could not be removed. */
  removeStoredFiles(userId: string): Promise<void>;
  stripeCustomerId(userId: string): Promise<string | null>;
  stripeConfigured(): boolean;
  listPaymentIntentStatuses(customerId: string): Promise<string[]>;
  deleteStripeCustomer(customerId: string, userId: string): Promise<StripeCustomerDeleteResult>;
  applePlan(userId: string): Promise<AppleRevokePlan>;
  revokeApple(userId: string): Promise<"revoked" | "failed">;
  recordAppleSkip(reason: AppleSkipReason): void;
  anonymize(userId: string): Promise<AnonymizeResult>;
  deleteAuthUser(userId: string): Promise<AuthUserDeleteResult>;
}

export interface AccountDeletionResult {
  ok: boolean;
  status: number;
  message?: string;
  code?: string;
  retryable?: boolean;
  /** True only when this attempt changed neither the database nor Stripe. */
  nothingDeleted?: boolean;
}

export function stripeCustomerDeleteIdempotencyKey(userId: string): string {
  return `delete-customer-${userId}`;
}

export function isStripeCustomerAlreadyGone(error: StripeCustomerDeleteError): boolean {
  return error.statusCode === 404 || error.code === "resource_missing";
}

export function firstOpenPaymentIntent(statuses: readonly string[]): OpenPaymentIntentStatus | null {
  for (const status of OPEN_PAYMENT_INTENT_STATUSES) {
    if (statuses.includes(status)) return status;
  }
  return null;
}

export function signedInWithApple(identity: AppleIdentity): boolean {
  if (identity.provider === "apple") return true;
  if (identity.providers?.includes("apple")) return true;
  return identity.identityProviders?.includes("apple") ?? false;
}

export function planAppleRevoke(input: {
  signedInWithApple: boolean;
  secretConfigured: boolean;
  hasRefreshToken: boolean;
}): AppleRevokePlan {
  if (!input.signedInWithApple) return { action: "skip", reason: "not_apple" };
  if (!input.secretConfigured) return { action: "skip", reason: "secret_not_configured" };
  if (!input.hasRefreshToken) return { action: "skip", reason: "no_refresh_token" };
  return { action: "revoke" };
}

export function appleSkipLog(reason: AppleSkipReason): string {
  switch (reason) {
    case "secret_not_configured":
      return "delete-account: Apple client secret is not configured; Sign in with Apple was not revoked. Account deletion will continue.";
    case "no_refresh_token":
      return "delete-account: no Apple refresh token is stored; Sign in with Apple was not revoked. Account deletion will continue.";
    case "revoke_failed":
      return "delete-account: Apple revoke failed; account deletion will continue.";
  }
}

function retry(status: number, message: string, code?: string, nothingDeleted = true): AccountDeletionResult {
  return {
    ok: false,
    status,
    retryable: true,
    message,
    nothingDeleted,
    ...(code ? { code } : {}),
  };
}

function activeOrder(): AccountDeletionResult {
  return retry(409, ACTIVE_ORDER_MESSAGE, ACTIVE_ORDER_CODE);
}

/**
 * Delete one account. `confirm` must be the exact phrase. Callers must pass
 * the JWT user from `getUser` and must ignore any user id in the request body.
 */
export async function runAccountDeletion(
  confirm: unknown,
  io: AccountDeletionIO,
): Promise<AccountDeletionResult> {
  let user: { id: string } | null;
  try {
    user = await io.getUser();
  } catch {
    return retry(503, SESSION_FAILED_MESSAGE);
  }
  if (!user) return { ok: false, status: 401, message: "Not authenticated" };

  if (confirm !== CONFIRM_PHRASE) return { ok: false, status: 400, message: CONFIRM_MESSAGE };

  let reason: string | null;
  try {
    reason = await io.blockReason(user.id);
  } catch {
    return retry(503, BLOCK_CHECK_FAILED_MESSAGE);
  }
  if (reason) return activeOrder();

  let customerId: string | null;
  try {
    customerId = await io.stripeCustomerId(user.id);
  } catch {
    return retry(503, PROFILE_CHECK_FAILED_MESSAGE);
  }

  if (customerId) {
    let configured = false;
    try {
      configured = io.stripeConfigured();
    } catch {
      return retry(503, STRIPE_UNCONFIGURED_MESSAGE);
    }
    if (!configured) return retry(503, STRIPE_UNCONFIGURED_MESSAGE);

    let statuses: string[];
    try {
      statuses = await io.listPaymentIntentStatuses(customerId);
    } catch {
      return retry(503, STRIPE_LIST_FAILED_MESSAGE);
    }
    if (firstOpenPaymentIntent(statuses)) {
      return retry(409, OPEN_PAYMENT_MESSAGE, OPEN_PAYMENT_CODE);
    }
  }

  let marked: MarkDeletionPendingResult;
  try {
    marked = await io.markDeletionPending(user.id);
  } catch {
    return retry(503, PENDING_MARK_FAILED_MESSAGE);
  }
  if (marked === "blocked") return activeOrder();
  if (marked !== "marked") return retry(503, PENDING_MARK_FAILED_MESSAGE);

  try {
    await io.removeStoredFiles(user.id);
  } catch {
    return retry(503, STORAGE_REMOVE_FAILED_MESSAGE, undefined, false);
  }

  let anonymized: AnonymizeResult;
  try {
    anonymized = await io.anonymize(user.id);
  } catch {
    return retry(503, ANONYMIZE_FAILED_MESSAGE, undefined, false);
  }
  if (!anonymized.ok) return activeOrder();

  if (customerId) {
    let deleted: StripeCustomerDeleteResult;
    try {
      deleted = await io.deleteStripeCustomer(customerId, user.id);
    } catch {
      return retry(503, STRIPE_RETRY_AFTER_PENDING_MESSAGE, undefined, false);
    }
    if (deleted === "error") return retry(503, STRIPE_RETRY_AFTER_PENDING_MESSAGE, undefined, false);
  }

  try {
    const apple = await io.applePlan(user.id);
    if (apple.action === "revoke") {
      try {
        const revoked = await io.revokeApple(user.id);
        if (revoked === "failed") io.recordAppleSkip("revoke_failed");
      } catch {
        io.recordAppleSkip("revoke_failed");
      }
    } else if (apple.reason !== "not_apple") {
      io.recordAppleSkip(apple.reason);
    }
  } catch {
    io.recordAppleSkip("revoke_failed");
  }

  let authResult: AuthUserDeleteResult;
  try {
    authResult = await io.deleteAuthUser(user.id);
  } catch {
    return retry(503, AUTH_DELETE_FAILED_MESSAGE, undefined, false);
  }
  if (authResult === "error") return retry(503, AUTH_DELETE_FAILED_MESSAGE, undefined, false);

  return { ok: true, status: 200 };
}
