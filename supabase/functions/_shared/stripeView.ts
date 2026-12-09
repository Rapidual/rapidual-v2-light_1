import type { SetupIntentView, StripeChargeView } from "../../../packages/utils/src/billing.ts";

export function stripeIdOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value && typeof (value as { id: unknown }).id === "string") {
    return (value as { id: string }).id;
  }
  return null;
}

export function chargeView(pi: {
  id: string;
  amount: number;
  amount_received?: number | null;
  currency: string;
  customer: unknown;
  metadata?: Record<string, string> | null;
}): StripeChargeView {
  return {
    id: pi.id,
    amount: pi.amount,
    amountReceived: typeof pi.amount_received === "number" ? pi.amount_received : null,
    currency: pi.currency,
    customerId: stripeIdOf(pi.customer),
    metadata: pi.metadata ?? {},
  };
}

export function setupView(si: {
  id: string;
  status: string;
  customer: unknown;
  payment_method: unknown;
  metadata?: Record<string, string> | null;
}): SetupIntentView {
  return {
    id: si.id,
    status: si.status,
    customerId: stripeIdOf(si.customer),
    paymentMethodId: stripeIdOf(si.payment_method),
    metadata: si.metadata ?? {},
  };
}
