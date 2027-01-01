import { linkTipCents, linkTipMessage, type LinkTip, type LinkTipCode } from "../../../packages/tracking-link/src/tips.ts";

/**
 * Pays a tip from a tracking link. The page sends its link, an amount, and a card it typed into Stripe's own form. Everything else,
 * the order and the driver included, comes from the link. The database holds the one place a delivery has for a tip, and Stripe gets
 * an idempotency key made from that row, so the same tap twice, or a crash halfway, is still one charge.
 */
export interface StripeSaid { id: string; status: string; amount: number; clientSecret: string | null }
export type Charge = { intent: StripeSaid; code?: string } | { declined: string } | { unknown: true };
export interface Reserved { code: string; mine?: boolean; tip_id?: string; cents?: number; intent?: string | null; confirmation?: string }
export interface Settled { code: string; tip_id?: string; cents?: number; paid_at?: string; ref?: string; intent?: string }

export interface TipDeps {
  reserve(input: { tokenHash: string; ipHash: string; attempt: string; cents: number; confirmation: string }): Promise<Reserved>;
  settle(input: { tip: string | null; intent: string | null; status: string; cents: number | null }): Promise<Settled>;
  toCheck(tokenHash: string, tip: string): Promise<{ tip_id: string; status: string; intent: string | null; cents: number; confirmation: string } | null>;
  refunded(intent: string, cents: number): Promise<boolean>;
  /** Makes the payment and tries it, in one call. */
  charge(input: { tip: string; cents: number; confirmation: string }): Promise<Charge>;
  retrieve(intent: string): Promise<StripeSaid | null>;
  cancel(intent: string): Promise<StripeSaid | null>;
  /** Gives all of it back, once. How many cents went back, or null. */
  refund(intent: string, tip: string): Promise<number | null>;
}
export interface TipAnswer { status: number; body: Record<string, unknown> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, CTOKEN = /^ctoken_[A-Za-z0-9_]{5,200}$/;
const no = (code: LinkTipCode, status: number, more: Record<string, unknown> = {}): TipAnswer => ({ status, body: { ok: false, code, message: linkTipMessage(code), ...more } });
const paid = (s: { cents?: number; paid_at?: string; ref?: string; tip_id?: string }): TipAnswer => ({ status: 200, body: { ok: true, tip: { state: "paid", tipId: s.tip_id, amountCents: s.cents, paidAt: s.paid_at, ref: s.ref } satisfies LinkTip } });
/** Someone else's tip got here first. That's fine, and it isn't this person's to see. */
const already: TipAnswer = { status: 409, body: { ok: false, code: "already", message: "Someone already tipped for this delivery. Your card wasn't charged.", tip: { state: "paid" } satisfies LinkTip } };
const FIXABLE: Record<string, LinkTipCode> = { insufficient_funds: "insufficient_funds", expired_card: "expired_card", incorrect_cvc: "incorrect_cvc" };

/** Writes down what Stripe said. If it was paid second, the money goes straight back. */
export async function writeDown(deps: Pick<TipDeps, "settle" | "refund" | "refunded">, tip: string | null, pi: { id: string; status: string; amount: number }): Promise<Settled> {
  const s = await deps.settle({ tip, intent: pi.id, status: pi.status, cents: pi.amount });
  if (s.code !== "refund" || !s.tip_id) return s;
  const back = await deps.refund(pi.id, s.tip_id);
  if (back === null) throw new Error("A second tip has to go back, and Stripe didn't answer");
  await deps.refunded(pi.id, back);
  return { ...s, code: "refunded" };
}

async function answer(deps: TipDeps, tip: string, charge: Charge): Promise<TipAnswer> {
  if ("unknown" in charge) return no("unknown", 503, { tipId: tip });
  if ("declined" in charge) { await deps.settle({ tip, intent: null, status: "failed", cents: null }); return no(FIXABLE[charge.declined] ?? "declined", 402); }
  const { intent } = charge, s = await writeDown(deps, tip, intent);
  if (s.code === "paid") return paid(s);
  if (s.code === "refunded") return already;
  if (s.code === "action") return { status: 402, body: { ok: false, code: "authentication_required", message: "Your bank wants to check it's you.", clientSecret: intent.clientSecret, tipId: tip } };
  if (s.code === "processing") return { status: 202, body: { ok: true, tip: { state: "busy", tipId: tip, amountCents: intent.amount } satisfies LinkTip } };
  return no(FIXABLE[charge.code ?? ""] ?? "declined", 402);
}

/** One that never finished: somebody closed the page, or we lost the line. Stripe knows which. */
async function finishOld(deps: TipDeps, r: Reserved): Promise<void> {
  const tip = r.tip_id!;
  let pi: StripeSaid | null = null;
  if (r.intent) pi = await deps.retrieve(r.intent);
  else {
    // The same key as the first time, so this finds that charge and can't make another.
    const c = await deps.charge({ tip, cents: r.cents!, confirmation: r.confirmation! });
    if ("declined" in c) { await deps.settle({ tip, intent: null, status: "failed", cents: null }); return; }
    if ("intent" in c) pi = c.intent;
  }
  if (!pi) return;
  if (!["succeeded", "processing", "canceled"].includes(pi.status)) pi = (await deps.cancel(pi.id)) ?? pi;
  await writeDown(deps, tip, pi);
}

export async function payTip(deps: TipDeps, input: { tokenHash: string; ipHash: string; body: Record<string, unknown> | null }): Promise<TipAnswer> {
  const cents = linkTipCents(input.body?.amountCents), attempt = input.body?.attemptId, confirmation = input.body?.confirmationToken;
  if (cents === null) return no("amount", 400);
  if (typeof attempt !== "string" || !UUID.test(attempt) || typeof confirmation !== "string" || !CTOKEN.test(confirmation)) return no("invalid", 400);
  const ask = () => deps.reserve({ tokenHash: input.tokenHash, ipHash: input.ipHash, attempt, cents, confirmation });
  let r = await ask();
  if (r.code === "look") { await finishOld(deps, r); r = await ask(); }
  if (r.code === "create" || r.code === "resume") {
    if (r.intent) { const pi = await deps.retrieve(r.intent); return answer(deps, r.tip_id!, pi ? { intent: pi } : { unknown: true }); }
    return answer(deps, r.tip_id!, await deps.charge({ tip: r.tip_id!, cents: r.cents!, confirmation: r.confirmation! }));
  }
  if (r.code === "paid") return r.mine && r.tip_id ? checkTip(deps, { tokenHash: input.tokenHash, body: { tipId: r.tip_id } }) : already;
  if (r.code === "failed") return no("declined", 402);
  if (r.code === "busy" || r.code === "look") return no("busy", 409);
  if (r.code === "expired") return { status: 410, body: { ok: false, code: "expired", message: "This tracking link has expired. Nothing was charged." } };
  if (r.code === "limit") return no("limit", 429);
  if (r.code === "closed") return no("closed", 409);
  if (r.code === "amount") return no("amount", 400);
  return no("invalid", 400);
}

/** After the bank's check, or a lost connection: what happened? Only the link that started it can ask. */
export async function checkTip(deps: TipDeps, input: { tokenHash: string; body: Record<string, unknown> | null }): Promise<TipAnswer> {
  const tip = input.body?.tipId;
  if (typeof tip !== "string" || !UUID.test(tip)) return no("invalid", 400);
  const row = await deps.toCheck(input.tokenHash, tip);
  if (!row) return no("invalid", 404);
  if (row.status === "paid") return paid(await deps.settle({ tip, intent: row.intent, status: "succeeded", cents: row.cents }));
  if (row.status === "duplicate") return already;
  if (row.status === "failed" || row.status === "canceled") return no("declined", 402);
  if (!row.intent) return answer(deps, tip, await deps.charge({ tip, cents: row.cents, confirmation: row.confirmation }));
  const pi = await deps.retrieve(row.intent);
  return answer(deps, tip, pi ? { intent: pi } : { unknown: true });
}
