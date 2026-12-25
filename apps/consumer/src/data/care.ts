import { refundOrder } from "@/admin/data";
import { supabase } from "@/lib/supabase";

type Row = Record<string, unknown>;
const row = (v: unknown): Row | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const cents = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0);

export interface DamageClaim { item: string; askedCents: number; paidCents: number; open: boolean; answer: string | null }
/** What the server will let them ask for on this order right now, and what they already asked. */
export interface Care {
  homeAt: string | null; until: string | null; addressId: string | null; bags: number;
  canRewash: boolean; canRefund: boolean; refundCents: number; canClaimDamage: boolean; damageLeftCents: number;
  rewash: { orderId: string; scheduledFor: string | null; delivered: boolean } | null;
  refund: { open: boolean; answer: string | null } | null;
  damage: DamageClaim[];
}
export function readCare(data: unknown): Care | null {
  const r = row(data);
  if (!r) return null;
  const again = row(r.rewash), refund = row(r.refund), againId = text(again?.order_id);
  return {
    homeAt: text(r.home_at), until: text(r.until), addressId: text(r.address_id), bags: Math.max(1, cents(r.bags)),
    canRewash: r.can_rewash === true, canRefund: r.can_refund === true, refundCents: cents(r.refund_cents), canClaimDamage: r.can_claim_damage === true, damageLeftCents: cents(r.damage_left_cents),
    rewash: againId ? { orderId: againId, scheduledFor: text(again?.scheduled_for), delivered: again?.stage === "delivered" } : null,
    refund: refund ? { open: refund.open === true, answer: text(refund.answer) } : null,
    damage: (Array.isArray(r.damage) ? r.damage : []).flatMap((d) => {
      const x = row(d), item = text(x?.item);
      return x && item ? [{ item, askedCents: cents(x.asked_cents), paidCents: cents(x.paid_cents), open: x.open === true, answer: text(x.answer) }] : [];
    }),
  };
}

/** Null when it's off, or nothing to offer. Undefined when it couldn't be read. */
export async function fetchCare(orderId: string): Promise<Care | null | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("care_options", { p_order: orderId });
    return error ? (status === 404 || error.code === "P0002" ? null : undefined) : readCare(data);
  } catch {
    return undefined;
  }
}

const AGAIN = "That didn't go through. Try again. You can't ask twice by accident.";
type Saved<T> = { ok: true; value: T } | { ok: false; message: string };
/** Reasons we wrote for people to read come back as P0001. Anything else gets our own words. */
async function ask(name: string, args: Row): Promise<Saved<unknown>> {
  try {
    const { data, error } = await supabase.rpc(name, args);
    if (!error) return { ok: true, value: data };
    return { ok: false, message: error.code === "P0001" ? error.message : AGAIN };
  } catch {
    return { ok: false, message: "You're offline. Nothing was sent." };
  }
}
export const bookRewash = (orderId: string, startsAt: string, bags: number, note: string, photo: string | null) => ask("book_rewash", { p_order: orderId, p_starts_at: startsAt, p_bags: bags, p_note: note, p_photo: photo });
export const askRefund = (orderId: string, note: string, photo: string | null) => ask("ask_refund", { p_order: orderId, p_note: note, p_photo: photo });
export const claimDamage = (orderId: string, item: string, amount: number, note: string, photo: string) => ask("claim_damage", { p_order: orderId, p_item: item, p_cents: amount, p_note: note, p_photo: photo });

// ── Admin ──
export interface CareCase {
  id: string; orderId: string; wants: "rewash" | "refund" | "damage"; item: string | null; askedCents: number; decidedCents: number; open: boolean; answer: string | null;
  homeAt: string | null; askedAt: string | null; cardCents: number; damageLeftCents: number; byHandCents: number; byHandHow: string | null; rewashFor: string | null;
  refund: { cents: number; failed: boolean; unsure: boolean; failure: string | null } | null;
}
export function readCase(data: unknown): CareCase | null {
  const r = row(data), id = text(r?.id), orderId = text(r?.order_id), wants = (["rewash", "refund", "damage"] as const).find((w) => w === r?.wants), refund = row(r?.refund);
  if (!r || !id || !orderId || !wants) return null;
  return {
    id, orderId, wants, item: text(r.item), askedCents: cents(r.asked_cents), decidedCents: cents(r.decided_cents), open: r.open === true, answer: text(r.answer), homeAt: text(r.home_at), askedAt: text(r.asked_at),
    cardCents: cents(r.card_cents), damageLeftCents: cents(r.damage_left_cents), byHandCents: cents(r.by_hand_cents), byHandHow: text(r.by_hand_how), rewashFor: text(r.rewash_for),
    refund: refund ? { cents: cents(refund.cents), failed: refund.failed === true, unsure: refund.unsure === true, failure: text(refund.failure) } : null,
  };
}
/** Null for an ordinary report. Undefined when it couldn't be read. */
export async function fetchCase(claimId: string): Promise<CareCase | null | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("care_case", { p_claim: claimId });
    return error ? (status === 404 ? null : undefined) : readCase(data);
  } catch {
    return undefined;
  }
}
const said = async (r: Promise<Saved<unknown>>): Promise<string | null> => { const done = await r; return done.ok ? null : done.message; };
export const decline = (id: string, answer: string) => said(ask("decline_care", { p_claim: id, p_answer: answer }));
export const payByHand = (id: string, how: string) => said(ask("pay_damage_by_hand", { p_claim: id, p_how: how }));
/** The claim's own id is the refund's id, so it can't be sent twice, whoever taps it. */
export async function payToCard(c: CareCase, total: number): Promise<string | null> {
  if (c.wants === "damage") {
    const problem = await said(ask("decide_damage", { p_claim: c.id, p_cents: total }));
    if (problem) return problem;
  }
  const toCard = c.refund ? c.refund.cents : Math.min(total, c.cardCents);
  if (toCard <= 0) return null;
  return refundOrder({ orderId: c.orderId, cents: toCard, reason: c.wants === "damage" ? "damage" : "quality", note: c.wants === "damage" ? `Damaged: ${c.item ?? "an item"}` : "Asked for a full refund", requestId: c.id });
}

// ── WashHQ ──
export interface RewashNote { orderId: string; note: string | null; photoPath: string | null }
export async function fetchRewashNotes(): Promise<RewashNote[]> {
  try {
    const { data, error } = await supabase.rpc("rewash_notes");
    return error || !Array.isArray(data) ? [] : (data as Row[]).flatMap((r) => (text(r.order_id) ? [{ orderId: text(r.order_id)!, note: text(r.note), photoPath: text(r.photo_path) }] : []));
  } catch {
    return [];
  }
}
