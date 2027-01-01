import { supabase } from "@/lib/supabase";

/** A driver earns the first eight. A store has the last two, and a refund is below zero. */
export type PayKind = "trip" | "tip" | "cancel_fee" | "laundry" | "store" | "bundle" | "miles" | "top_up" | "sale" | "refund";
export interface PayEntry { id: number; kind: PayKind; cents: number; at: string; paid: boolean }
export interface Payout { id: string; cents: number; status: "new" | "sent" | "failed"; at: string; items: number }
export interface Pay {
  mode: "off" | "test" | "live";
  /** Everything earned that no payout covers yet. */
  owedCents: number;
  /** The part that goes out at the next run. The rest was earned this week. */
  dueCents: number;
  sendingCents: number;
  /** A Monday, as YYYY-MM-DD. */
  nextPayday: string;
  account: { ready: boolean; needsInfo: boolean } | null;
  payouts: Payout[];
  entries: PayEntry[];
}

type Row = Record<string, unknown>;
const row = (value: unknown): Row => (typeof value === "object" && value !== null ? (value as Row) : {});
const list = (value: unknown): Row[] => (Array.isArray(value) ? value.map(row) : []);
const whole = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);
const KINDS: readonly unknown[] = ["trip", "tip", "cancel_fee", "laundry", "store", "bundle", "miles", "top_up", "sale", "refund"];

/** Null when it isn't an answer we understand. Money is never guessed. */
export function readPay(value: unknown): Pay | null {
  const r = row(value);
  const owedCents = whole(r.owed_cents);
  const dueCents = whole(r.due_cents);
  const sendingCents = whole(r.sending_cents);
  if (owedCents === null || dueCents === null || sendingCents === null || typeof r.next_payday !== "string") return null;
  const account = row(r.account);
  return {
    mode: r.mode === "test" || r.mode === "live" ? r.mode : "off",
    owedCents, dueCents, sendingCents,
    nextPayday: r.next_payday,
    account: typeof account.ready === "boolean" ? { ready: account.ready, needsInfo: account.needs_info === true } : null,
    payouts: list(r.payouts).flatMap((p) => {
      const cents = whole(p.cents);
      return typeof p.id === "string" && cents !== null && typeof p.at === "string"
        ? [{ id: p.id, cents, at: p.at, items: whole(p.items) ?? 0, status: p.status === "sent" ? "sent" as const : p.status === "failed" ? "failed" as const : "new" as const }] : [];
    }),
    entries: list(r.entries).flatMap((e) => {
      const id = whole(e.id);
      const cents = whole(e.cents);
      return id !== null && cents !== null && typeof e.at === "string" && KINDS.includes(e.kind) ? [{ id, cents, at: e.at, kind: e.kind as PayKind, paid: e.paid === true }] : [];
    }),
  };
}

export async function fetchPay(from: "my_pay" | "my_sales" = "my_pay"): Promise<Pay | null> {
  try {
    const { data, error } = await supabase.rpc(from);
    return error ? null : readPay(data);
  } catch {
    return null;
  }
}

/** Trips and cancel fees between two days. Tips come from the earnings report. Null when it didn't load. */
export async function fetchTripPay(from: string, to: string): Promise<{ cents: number; trips: number } | null> {
  try {
    const { data, error } = await supabase.rpc("my_trip_pay", { p_from: from, p_to: to });
    if (error || !Array.isArray(data)) return null;
    return list(data).reduce<{ cents: number; trips: number }>((sum, d) => ({ cents: sum.cents + (whole(d.cents) ?? 0), trips: sum.trips + (whole(d.trips) ?? 0) }), { cents: 0, trips: 0 });
  } catch {
    return null;
  }
}

const NO_ANSWER = "Stripe didn't open. Try again in a minute.";

export type PayFunction = "driver-payouts" | "partner-payouts";

async function ask(name: PayFunction, action: "open" | "refresh"): Promise<{ url?: string; message: string | null }> {
  try {
    const { data, error } = await supabase.functions.invoke(name, { body: { action } });
    let body = (data ?? null) as { ok?: boolean; url?: string; message?: string } | null;
    const context = (error as { context?: unknown } | null)?.context;
    if (!body && context instanceof Response) body = await (context.json() as Promise<typeof body>).catch(() => null);
    return body?.ok === true ? { url: body.url, message: null } : { message: body?.message ?? NO_ANSWER };
  } catch {
    return { message: "You're offline. Try again when you're back." };
  }
}

/** A link to Stripe's own page: setup, then their account. */
export async function payoutLink(name: PayFunction = "driver-payouts"): Promise<{ url: string } | { message: string }> {
  const answer = await ask(name, "open");
  return answer.url?.startsWith("https://") ? { url: answer.url } : { message: answer.message ?? NO_ANSWER };
}

/** Has Stripe look at the account again, after they come back from its page. */
export const refreshPayoutAccount = async (name: PayFunction = "driver-payouts"): Promise<void> => { await ask(name, "refresh"); };
