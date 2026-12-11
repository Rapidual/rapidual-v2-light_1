/**
 * A secret-key PaymentMethod detach works on any card in the Stripe account.
 * The caller may touch a card only when it is attached to their Stripe customer.
 */

export function cardBelongsToCustomer(
  paymentMethodCustomer: string | null | undefined,
  callerCustomerId: string,
): boolean {
  return typeof paymentMethodCustomer === "string"
    && paymentMethodCustomer.length > 0
    && paymentMethodCustomer === callerCustomerId;
}

export type OwnedCardAction = "detach" | "set_default";

export type OwnedCardResult =
  | { ok: true }
  | { ok: false; status: 403; code: "forbidden"; message: string };

const FORBIDDEN: OwnedCardResult = {
  ok: false,
  status: 403,
  code: "forbidden",
  message: "You can only change a card on your account.",
};

export async function useOwnedCard(input: {
  callerCustomerId: string;
  paymentMethodId: string;
  userId: string;
  action: OwnedCardAction;
  retrieve: (id: string) => Promise<{ customer: string | null }>;
  act: () => Promise<void>;
  recordError: (message: string, context: Record<string, string>) => Promise<void>;
}): Promise<OwnedCardResult> {
  let customer: string | null = null;
  try {
    customer = (await input.retrieve(input.paymentMethodId)).customer;
  } catch (error) {
    await log(input, "card lookup failed", null, error);
    return FORBIDDEN;
  }
  if (!cardBelongsToCustomer(customer, input.callerCustomerId)) {
    await log(input, "card does not belong to the caller", customer, null);
    return FORBIDDEN;
  }
  await input.act();
  return { ok: true };
}

async function log(
  input: { paymentMethodId: string; userId: string; action: OwnedCardAction; recordError: (message: string, context: Record<string, string>) => Promise<void> },
  message: string,
  foreignCustomer: string | null,
  error: unknown,
): Promise<void> {
  const detail = error instanceof Error ? error.message : message;
  try {
    await input.recordError(detail.slice(0, 500), {
      action: input.action,
      user_id: input.userId,
      payment_method_id: input.paymentMethodId,
      ...(foreignCustomer ? { foreign_customer_id: foreignCustomer } : {}),
    });
  } catch {
    // The refusal still stands if the log write fails.
  }
}
