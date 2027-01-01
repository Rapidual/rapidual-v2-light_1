import { hand, toCsv } from "@/admin/sameday/export";
import { ask, tell } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";

type Row = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** Null if any of them is missing. A total with a hole in it isn't a total. */
const all = <K extends string>(v: Row, keys: readonly K[]): Record<K, number> | null => { const out = {} as Record<K, number>; for (const k of keys) { const n = num(v[k]); if (n === null) return null; out[k] = n; } return out; };

const SUMS = ["orders", "known", "laundry_cents", "trip_cents", "delivery_cents", "commission_cents", "discount_cents", "service_cents", "store_cents", "refund_cents", "tip_cents", "stripe_cents", "driver_cents", "prop22_cents", "wash_cents", "given_cents", "margin_service_cents"] as const;
export type Sums = Record<(typeof SUMS)[number], number> & { margin: number | null; feeExact: boolean };
export const GAPS: Record<string, string> = { bag_count: "WashHQ hasn't counted the bags", unpaid: "The card hasn't paid", wash_cost: "No wash cost is set", stripe_fee: "Stripe's fee isn't known", driver_pay: "A stop has no driver pay written down", receipt: "No store receipt", price: "The charge doesn't match its parts" };
export interface OrderProfit {
  id: string; kind: "laundry" | "store"; code: string; day: string; bags: number | null; riding: boolean; laundry: number; trip: number; delivery: number; commission: number; discount: number; service: number; store: number; charged: number;
  refund: number; stripe: number | null; exact: boolean; driver: number; prop22: number; wash: number | null; given: number; receipts: number | null; margin: number | null; missing: string[];
}
export interface RouteProfit { key: string; day: string; name: string; stops: number; laundry: number; store: number; dual: boolean; service: number; driver: number; margin: number | null; unknown: number }
export interface Costs { from: string; wash: number | null; bps: number | null; fixed: number | null }
export interface Board { on: boolean; month: string; to: string; test: boolean; starts: string | null; costs: Costs | null; sum: Sums; missing: { why: string; n: number }[]; orders: OrderProfit[]; routes: RouteProfit[]; look: number; feesMissing: number; oldCarts: number }

function readOrder(v: Row): OrderProfit | null {
  const n = all(v, ["laundry_cents", "trip_cents", "delivery_cents", "commission_cents", "store_items_cents", "store_tax_cents", "refund_cents", "driver_cents", "prop22_cents", "given_cents"] as const), id = text(v.order_id), day = text(v.day), kind = v.kind === "laundry" || v.kind === "store" ? v.kind : null;
  if (!n || !id || !day || !kind) return null;
  return { id, kind, code: text(v.code) ?? "", day, bags: num(v.bags), riding: v.riding === true, laundry: n.laundry_cents, trip: n.trip_cents, delivery: n.delivery_cents, commission: n.commission_cents, discount: num(v.discount_cents) ?? 0, service: num(v.service_cents) ?? 0, store: n.store_items_cents + n.store_tax_cents, charged: num(v.charged_cents) ?? 0,
    refund: n.refund_cents, stripe: num(v.stripe_cents), exact: v.stripe_exact === true, driver: n.driver_cents, prop22: n.prop22_cents, wash: num(v.wash_cents), given: n.given_cents, receipts: num(v.receipts_cents), margin: num(v.margin_cents), missing: (Array.isArray(v.missing) ? v.missing : []).filter((x): x is string => typeof x === "string") };
}
function readRoute(v: Row): RouteProfit | null {
  const n = all(v, ["stops", "laundry_stops", "store_stops", "service_cents", "driver_cents", "unknown"] as const), day = text(v.day);
  return n && day ? { key: `${day}-${text(v.driver_id) ?? ""}`, day, name: text(v.name) ?? "Driver", stops: n.stops, laundry: n.laundry_stops, store: n.store_stops, dual: v.dual === true, service: n.service_cents, driver: n.driver_cents, margin: num(v.margin_cents), unknown: n.unknown } : null;
}
export function readBoard(v: unknown): Board | null {
  if (!isRow(v) || !isRow(v.sum) || !Array.isArray(v.orders) || !Array.isArray(v.routes)) return null;
  const s = all(v.sum, SUMS), n = all(v, ["look", "fees_missing", "old_carts"] as const), month = text(v.month), to = text(v.to), c = isRow(v.costs) ? v.costs : null, from = c ? text(c.from) : null;
  const orders = v.orders.filter(isRow).map(readOrder), routes = v.routes.filter(isRow).map(readRoute);
  if (!s || !n || !month || !to || orders.includes(null) || routes.includes(null)) return null;
  return { on: v.on === true, month, to, test: v.test !== false, starts: text(v.starts), costs: c && from ? { from, wash: num(c.wash_cents), bps: num(c.stripe_bps), fixed: num(c.stripe_fixed_cents) } : null, sum: { ...s, margin: num(v.sum.margin_cents), feeExact: v.sum.fee_exact === true },
    missing: Object.entries(isRow(v.missing) ? v.missing : {}).flatMap(([k, x]) => { const count = num(x); return count ? [{ why: GAPS[k] ?? k, n: count }] : []; }).sort((a, b) => b.n - a.n), orders: orders as OrderProfit[], routes: routes as RouteProfit[], look: n.look, feesMissing: n.fees_missing, oldCarts: n.old_carts };
}
export const fetchBooks = (month: string) => ask("money_board", readBoard, { p_month: month });

export interface TaxDriver { id: string; name: string; paid: number; pay: number; tips: number; topUps: number; health: number; payouts: number; owed: number; test: number; stripeReady: boolean; needsForm: boolean }
export interface TaxYear { year: number; limit: number; limitKnown: boolean; drivers: TaxDriver[] }
export function readTaxYear(v: unknown): TaxYear | null {
  const year = isRow(v) ? num(v.year) : null, limit = isRow(v) ? num(v.limit_cents) : null;
  if (!isRow(v) || !year || !limit || !Array.isArray(v.drivers)) return null;
  const drivers = v.drivers.filter(isRow).map((d): TaxDriver | null => {
    const n = all(d, ["paid_cents", "pay_cents", "tips_cents", "top_up_cents", "health_cents", "payouts", "owed_cents", "test_cents"] as const), id = text(d.driver_id);
    return n && id ? { id, name: text(d.name) ?? "Driver", paid: n.paid_cents, pay: n.pay_cents, tips: n.tips_cents, topUps: n.top_up_cents, health: n.health_cents, payouts: n.payouts, owed: n.owed_cents, test: n.test_cents, stripeReady: d.stripe_ready === true, needsForm: d.needs_form === true } : null;
  });
  return drivers.includes(null) ? null : { year, limit, limitKnown: v.limit_known === true, drivers: drivers as TaxDriver[] };
}
export const fetchTaxYear = (year: number) => ask("driver_tax_year", readTaxYear, { p_year: year });

/** "210" and "2.10" for the wash. "2.9" for Stripe's percent. */
export const percentTyped = (typed: string): number | null => { const m = /^(\d{1,2})(?:\.(\d{1,2}))?%?$/.exec(typed.trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null; };
export const saveCosts = (c: { from: string; wash: number | null; bps: number | null; fixed: number | null; note: string }) => tell("save_costs", { p_from: c.from, p_wash_cents: c.wash, p_stripe_bps: c.bps, p_stripe_fixed_cents: c.fixed, p_note: c.note });
export const startBooks = (day: string | null) => tell("start_books", { p_day: day });

export type FileKind = "orders" | "journal" | "entries";
const usDay = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
const plain = (cents: number) => (cents / 100).toFixed(2);
/** The columns QuickBooks Online asks for when it imports journal entries. One entry a day. */
export const journalRows = (rows: readonly Row[], test: boolean): Row[] => rows.map((r) => {
  const day = String(r.day), debit = num(r.debit_cents) ?? 0, credit = num(r.credit_cents) ?? 0;
  return { "Journal No": `RAP-${day}`, "Journal Date": usDay(day), "Account": r.account, "Debits": debit ? plain(debit) : "", "Credits": credit ? plain(credit) : "", "Description": test ? "TEST MONEY. Don't post" : "Rapidual, one day" };
});
/** The file says which month and, before real money, that it's a test. */
export const bookFile = (kind: FileKind, month: string, test: boolean) => `rapidual-${kind}-${month.slice(0, 7)}${test ? "-TEST" : ""}.csv`;
const readFile = (v: unknown) => (isRow(v) && Array.isArray(v.rows) ? { test: v.test !== false, rows: v.rows.filter(isRow) } : null);
/** Null when it was handed over. Otherwise, what to say. */
export async function exportBooks(month: string, kind: FileKind): Promise<string | null> {
  const got = await ask("money_export", readFile, { p_month: month, p_kind: kind });
  if (!got) return "The numbers didn't load. Try again.";
  if (got === "old") return "The server doesn't have this yet. Apply migration 0132.";
  if (got.rows.length === 0) return "Nothing happened that month.";
  try {
    const rows = kind === "journal" ? journalRows(got.rows, got.test) : got.rows.map((r) => ({ ...r, ...(Array.isArray(r.missing) ? { missing: r.missing.join(" ") } : {}) }));
    await hand(bookFile(kind, month, got.test), toCsv(rows));
    return null;
  } catch {
    return "The file didn't open. Try again.";
  }
}
export async function exportTaxYear(t: TaxYear): Promise<string | null> {
  try {
    await hand(`rapidual-1099-nec-${t.year}.csv`, toCsv(t.drivers.map((d) => ({ driver: d.name, driver_id: d.id, paid_cents: d.paid, of_that_pay_cents: d.pay, of_that_tips_cents: d.tips, of_that_prop22_top_ups_cents: d.topUps, of_that_health_stipend_cents: d.health, payouts: d.payouts, needs_1099_nec: d.needsForm, tax_details_with_stripe: d.stripeReady, earned_not_paid_yet_cents: d.owed }))));
    return null;
  } catch {
    return "The file didn't open. Try again.";
  }
}
