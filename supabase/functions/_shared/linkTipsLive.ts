import { adminClient, stripe } from "./clients.ts";
import type { Charge, Reserved, Settled, StripeSaid, TipDeps } from "./linkTips.ts";

/** The real Stripe and the real database behind linkTips.ts. The webhook uses the same ones. */
interface Intent { id: string; status: string; amount: number; client_secret?: string | null; last_payment_error?: { code?: string | null; decline_code?: string | null } | null }
const said = (pi: Intent): StripeSaid => ({ id: pi.id, status: pi.status, amount: pi.amount, clientSecret: pi.client_secret ?? null });

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await adminClient.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}
/** Stripe throws for a decline. Everything else it throws means we don't know. */
function thrown(e: unknown): Charge {
  const err = (e && typeof e === "object" ? e : {}) as { type?: string; code?: string; decline_code?: string; statusCode?: number; payment_intent?: Intent };
  const why = err.decline_code ?? err.code ?? "declined";
  if (err.payment_intent?.id) return { intent: said(err.payment_intent), code: why };
  if (err.type === "StripeCardError") return { declined: why };
  // It read the request and refused it: an old card form, say. A key still in use is another matter.
  if (err.type === "StripeInvalidRequestError" && err.statusCode === 400) return { declined: "declined" };
  return { unknown: true };
}

export const linkTipDeps: TipDeps = {
  reserve: (i) => call<Reserved>("reserve_tracking_tip", { p_token_hash: i.tokenHash, p_ip_hash: i.ipHash, p_attempt: i.attempt, p_cents: i.cents, p_confirmation: i.confirmation }),
  settle: (i) => call<Settled>("settle_tracking_tip", { p_tip: i.tip, p_intent: i.intent, p_status: i.status, p_cents: i.cents }),
  toCheck: (tokenHash, tip) => call("tracking_tip_to_check", { p_token_hash: tokenHash, p_tip: tip }),
  refunded: (intent, cents) => call<boolean>("tracking_tip_refunded", { p_intent: intent, p_refunded: cents }),
  charge: async ({ tip, cents, confirmation }) => {
    try {
      const pi = await stripe.paymentIntents.create({
        amount: cents, currency: "usd", payment_method_types: ["card"], confirm: true, confirmation_token: confirmation,
        description: "Driver tip. All of it goes to the driver", metadata: { kind: "link_tip", tip_id: tip },
      }, { idempotencyKey: `link-tip:${tip}` }) as Intent;
      return { intent: said(pi), code: pi.last_payment_error?.decline_code ?? pi.last_payment_error?.code ?? undefined };
    } catch (e) { return thrown(e); }
  },
  retrieve: async (id) => { try { return said(await stripe.paymentIntents.retrieve(id) as Intent); } catch { return null; } },
  cancel: async (id) => { try { return said(await stripe.paymentIntents.cancel(id) as Intent); } catch { return linkTipDeps.retrieve(id); } },
  refund: async (id, tip) => { try { return (await stripe.refunds.create({ payment_intent: id, metadata: { kind: "link_tip", tip_id: tip } }, { idempotencyKey: `link-tip-back:${tip}` })).amount; } catch { return null; } },
};
