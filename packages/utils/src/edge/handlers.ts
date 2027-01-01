import {
  ACTIVE_ORDER_MESSAGE,
  isStripeCustomerAlreadyGone,
  orderIsActive,
  runAccountDeletion,
  type MarkDeletionPendingResult,
  type StripeCustomerDeleteError,
} from "../accountDeletion.ts";

/** JSON result from an edge handler. `text` is a non-JSON body (webhook signature errors). */
export interface HandlerResult {
  status: number;
  body?: Record<string, unknown>;
  text?: string;
}

/** Unsettled laundry money. A delivered order in one of these states still blocks deletion. */
const UNSETTLED_PAYMENT = new Set(["unpaid", "method_saved", "charging", "failed", "payment_needed", "authentication_required"]);

export interface DeleteAccountOrder {
  stage: string;
  paymentStatus?: string | null;
  paid?: boolean | null;
}

export interface StoredPhoto {
  bucket: string;
  path: string;
}

export interface DeleteAccountDeps {
  deleteUser: (id: string) => Promise<string | null>;
  orders?: DeleteAccountOrder[];
  retail?: { status: string }[];
  stripeCustomerId?: string | null;
  markDeletionPending?: (userId: string) => Promise<MarkDeletionPendingResult>;
  listPaymentIntentStatuses?: (customerId: string) => Promise<string[]>;
  deleteStripeCustomer?: (customerId: string) => Promise<void | "already_gone" | "error">;
  photos?: StoredPhoto[];
  removePhotos?: (files: StoredPhoto[]) => Promise<void>;
  anonymize?: (userId: string) => Promise<string | null>;
  purgeNames?: (userId: string) => Promise<void>;
}

export function deletionBlocked(orders: DeleteAccountOrder[] | undefined, retail: { status: string }[] | undefined): boolean {
  if (orders?.some((order) => {
    if (orderIsActive(order.stage)) return true;
    if (order.stage !== "delivered" || order.paid === true) return false;
    const status = order.paymentStatus ?? "";
    return UNSETTLED_PAYMENT.has(status);
  })) return true;
  return retail?.some((row) => orderIsActive(row.status)) ?? false;
}

/** Account deletion. This is the function the edge handler calls. */
export async function handleDeleteAccount(
  input: { confirm?: unknown },
  user: { id: string } | null,
  deps: DeleteAccountDeps,
): Promise<HandlerResult> {
  const blocked = deletionBlocked(deps.orders, deps.retail);
  const result = await runAccountDeletion(input.confirm, {
    getUser: async () => user,
    blockReason: async () => (blocked ? ACTIVE_ORDER_MESSAGE : null),
    markDeletionPending: async (id) => {
      if (!deps.markDeletionPending) return "marked";
      return deps.markDeletionPending(id);
    },
    stripeCustomerId: async () => deps.stripeCustomerId ?? null,
    stripeConfigured: () => Boolean(deps.stripeCustomerId),
    removeStoredFiles: async () => {
      if (deps.photos && deps.photos.length > 0 && deps.removePhotos) {
        await deps.removePhotos(deps.photos);
      }
    },
    listPaymentIntentStatuses: async (customerId) => {
      if (!deps.listPaymentIntentStatuses) return [];
      return deps.listPaymentIntentStatuses(customerId);
    },
    deleteStripeCustomer: async (customerId) => {
      if (!deps.deleteStripeCustomer) return "deleted";
      try {
        await deps.deleteStripeCustomer(customerId);
        return "deleted";
      } catch (error) {
        const shape = stripeShape(error);
        if (isStripeCustomerAlreadyGone(shape)) return "already_gone";
        return "error";
      }
    },
    applePlan: async () => ({ action: "skip", reason: "not_apple" }),
    revokeApple: async () => "revoked",
    recordAppleSkip: () => undefined,
    anonymize: async (id) => {
      if (deps.purgeNames) await deps.purgeNames(id);
      if (!deps.anonymize) return { ok: true };
      const error = await deps.anonymize(id);
      if (!error) return { ok: true };
      if (error.includes(ACTIVE_ORDER_MESSAGE)) {
        return { ok: false, blocked: true, message: ACTIVE_ORDER_MESSAGE };
      }
      throw new Error(error);
    },
    deleteAuthUser: async (id) => {
      const error = await deps.deleteUser(id);
      if (!error) return "deleted";
      if (/not found/i.test(error)) return "already_gone";
      return "error";
    },
  });
  return {
    status: result.status,
    body: {
      ok: result.ok,
      ...(result.message ? { message: result.message } : {}),
      ...(result.code ? { code: result.code } : {}),
      ...(result.nothingDeleted ? { nothingDeleted: true } : {}),
    },
  };
}

function stripeShape(error: unknown): StripeCustomerDeleteError {
  if (typeof error !== "object" || error === null) return {};
  const candidate = error as { statusCode?: unknown; code?: unknown };
  return {
    statusCode: typeof candidate.statusCode === "number" ? candidate.statusCode : undefined,
    code: typeof candidate.code === "string" ? candidate.code : undefined,
  };
}
