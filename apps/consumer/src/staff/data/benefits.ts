import { OFFLINE } from "@/admin/sameday/data";
import { uploadDriverPhoto, type RenewalKind } from "@/lib/driverApplication";
import { saidWhy } from "@/lib/saidWhy";
import { supabase } from "@/lib/supabase";
import { isRow } from "./driverPay";

type Row = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const pick = <T extends string>(v: unknown, of: readonly T[]): T | null => of.find((x) => x === v) ?? null;
/** What the server says. "old" when it doesn't have it yet, null when it didn't load. */
export async function ask<T>(name: string, read: (v: unknown) => T | null, args: Row = {}): Promise<T | "old" | null> {
  try {
    const { data, error, status } = await supabase.rpc(name, args);
    return error ? (status === 404 ? "old" : null) : read(data);
  } catch {
    return null;
  }
}
/** Null when it saved. Otherwise, what to say. */
export async function tell(name: string, args: Row): Promise<string | null> {
  try {
    const { error } = await supabase.rpc(name, args);
    return error ? saidWhy(error) : null;
  } catch {
    return OFFLINE;
  }
}
/** Uploads each one, then says where they are. */
export async function putPhotos(bucket: "driver-health" | "driver-incidents", uris: readonly string[]): Promise<{ paths: string[] } | { problem: string }> {
  const paths: string[] = [];
  for (const [i, uri] of uris.entries()) {
    const sent = await uploadDriverPhoto(`photo-${i + 1}`, uri, bucket);
    if ("problem" in sent) return sent;
    paths.push(sent.path);
  }
  return { paths };
}

// ── Papers ─────────────────────────────────────────────────
const LACKS = ["no_license", "license_ended", "no_insurance", "insurance_ended"] as const;
const PAYOUTS = ["ready", "needs_info", "none", "off"] as const;
export type Lack = (typeof LACKS)[number];
export interface Papers { license: string | null; insurance: string | null; lack: Lack | null; /** Whether a missing or ended one stops them from getting stops. */ gate: boolean; payout: (typeof PAYOUTS)[number]; applied: boolean; waiting: RenewalKind[] }
export function readPapers(v: unknown): Papers | null {
  if (!isRow(v) || typeof v.gate !== "boolean") return null;
  const waiting = (Array.isArray(v.waiting) ? v.waiting : []).flatMap((w) => pick(w, ["license", "insurance"] as const) ?? []);
  return { license: text(v.license), insurance: text(v.insurance), lack: pick(v.lack, LACKS), gate: v.gate, payout: pick(v.payout, PAYOUTS) ?? "off", applied: v.applied === true, waiting };
}
export const fetchPapers = () => ask("my_papers", readPapers);
export const LACK: Record<Lack, string> = { no_license: "We haven't checked their license", license_ended: "Their license has ended", no_insurance: "We haven't checked their insurance", insurance_ended: "Their insurance has ended" };

// ── Health stipend ─────────────────────────────────────────
export interface Quarter {
  quarter: string; ends: string; closed: boolean; minutes: number; halfMinutes: number; fullMinutes: number; weeklyHours: number; tier: 0 | 50 | 100;
  /** Null until that year's premium is saved. */ halfCents: number | null; fullCents: number | null; amountCents: number; lastDay: string; payBy: string;
  proof: { status: "submitted" | "approved" | "returned"; note: string | null; sentAt: string } | null; paid: { cents: number; at: string } | null;
}
export function readQuarter(v: unknown): Quarter | null {
  if (!isRow(v)) return null;
  const quarter = text(v.quarter), ends = text(v.ends), lastDay = text(v.last_day), minutes = num(v.minutes), half = num(v.half_minutes), full = num(v.full_minutes), weekly = num(v.weekly_hours), tier = v.tier === 0 || v.tier === 50 || v.tier === 100 ? v.tier : null;
  if (!quarter || !ends || !lastDay || minutes === null || half === null || full === null || weekly === null || tier === null) return null;
  const p = isRow(v.proof) ? v.proof : null, status = pick(p?.status, ["submitted", "approved", "returned"] as const), sentAt = text(p?.sent_at), paid = isRow(v.paid) ? v.paid : null, cents = num(paid?.cents), at = text(paid?.at);
  return { quarter, ends, closed: v.closed === true, minutes, halfMinutes: half, fullMinutes: full, weeklyHours: weekly, tier, halfCents: num(v.half_cents), fullCents: num(v.full_cents), amountCents: num(v.amount_cents) ?? 0, lastDay, payBy: text(v.pay_by) ?? lastDay,
    proof: status && sentAt ? { status, note: text(p?.note), sentAt } : null, paid: cents !== null && at ? { cents, at } : null };
}
export interface Health { on: boolean; now: Quarter | null; before: Quarter | null }
export const readHealth = (v: unknown): Health | null => {
  if (!isRow(v) || typeof v.on !== "boolean") return null;
  const now = readQuarter(v.now);
  return v.on && !now ? null : { on: v.on, now, before: readQuarter(v.before) };
};
export const fetchHealth = () => ask("my_health", readHealth);
export async function sendProof(quarter: string, uris: readonly string[]): Promise<string | null> {
  const put = await putPhotos("driver-health", uris);
  return "problem" in put ? put.problem : tell("send_health_proof", { p_quarter: quarter, p_photos: put.paths });
}
const QUARTER = { "01": "January to March", "04": "April to June", "07": "July to September", "10": "October to December" } as const;
/** "January to March 2027" */
export const quarterName = (day: string): string => `${QUARTER[day.slice(5, 7) as keyof typeof QUARTER] ?? "That quarter"} ${day.slice(0, 4)}`;
/** "192.9 hours" */
export const hours = (minutes: number): string => `${(Math.floor(minutes / 6) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 })} hours`;

// ── Accidents ──────────────────────────────────────────────
export const HAPPENED = [{ id: "crash", title: "A crash" }, { id: "injury", title: "Someone got hurt" }, { id: "property", title: "Something got damaged" }, { id: "threat", title: "Someone threatened me" }, { id: "other", title: "Something else" }] as const;
export const HURT = [{ id: "nobody", title: "Nobody is hurt" }, { id: "me", title: "I'm hurt" }, { id: "someone_else", title: "Someone else is hurt" }, { id: "both", title: "Both of us are hurt" }] as const;
export type Happened = (typeof HAPPENED)[number]["id"];
export type Hurt = (typeof HURT)[number]["id"];
export const INCIDENT = { new: "Sent to Rapidual", insurer: "With the insurer", closed: "Closed" } as const;
export type IncidentStatus = keyof typeof INCIDENT;
export interface MyIncident { id: string; at: string; title: string; status: IncidentStatus; claim: string | null }
export interface MyIncidents { on: boolean; insurer: string | null; insurerPhone: string | null; reports: MyIncident[] }
export const happenedTitle = (v: unknown): string => HAPPENED.find((h) => h.id === v)?.title ?? "Something else";
export const readIncidents = (v: unknown): MyIncidents | null => (isRow(v) && typeof v.on === "boolean" ? { on: v.on, insurer: text(v.insurer), insurerPhone: text(v.insurer_phone),
  reports: rows(v.reports).flatMap((r): MyIncident[] => { const id = text(r.id), at = text(r.at), status = pick(r.status, ["new", "insurer", "closed"] as const); return id && at && status ? [{ id, at, title: happenedTitle(r.kind), status, claim: text(r.claim_number) }] : []; }) } : null);
export const fetchIncidents = () => ask("my_incidents", readIncidents);
export interface NewIncident { happenedAt: string; kind: Happened; hurt: Hurt; care: boolean; police: boolean; place: string; details: string; others: string }
export async function sendIncident(i: NewIncident, uris: readonly string[], request: string): Promise<string | null> {
  const put = await putPhotos("driver-incidents", uris);
  return "problem" in put ? put.problem : tell("report_incident", { p: { happened_at: i.happenedAt, kind: i.kind, hurt: i.hurt, care: i.care, police: i.police, place: i.place, details: i.details, others: i.others }, p_photos: put.paths, p_request: request });
}

// ── For Ops ────────────────────────────────────────────────
export interface DriverPapers extends Papers { driverId: string; name: string; phone: string | null; /** Stops they have on days they can't drive. */ stops: number }
export interface PapersBoard { on: boolean; today: string; drivers: DriverPapers[] }
export const readPapersBoard = (v: unknown): PapersBoard | null => (isRow(v) && typeof v.on === "boolean" && text(v.today) ? { on: v.on, today: v.today as string, drivers: rows(v.drivers).flatMap((d): DriverPapers[] => { const p = readPapers(d), id = text(d.driver_id); return p && id ? [{ ...p, driverId: id, name: text(d.name) ?? "Driver", phone: text(d.phone), stops: num(d.stops) ?? 0 }] : []; }) } : null);
export const recordPapers = (driverId: string, license: string, insurance: string, note: string) => tell("record_driver_papers", { p_driver: driverId, p_license: license, p_insurance: insurance, p_note: note });

export interface DriverQuarter extends Quarter { driverId: string; name: string; on: boolean; photos: string[] }
export interface BenefitsBoard { on: boolean; premiums: { year: number; monthlyCents: number; source: string }[]; needsYear: number | null; quarters: { quarter: string; drivers: DriverQuarter[] }[] }
export const readBenefits = (v: unknown): BenefitsBoard | null => (isRow(v) && typeof v.on === "boolean" && Array.isArray(v.quarters) ? {
  on: v.on, needsYear: num(v.needs_year), premiums: rows(v.premiums).flatMap((p) => { const year = num(p.year), monthlyCents = num(p.monthly_cents); return year && monthlyCents ? [{ year, monthlyCents, source: text(p.source) ?? "" }] : []; }),
  quarters: rows(v.quarters).flatMap((q) => { const quarter = text(q.quarter); return quarter ? [{ quarter, drivers: rows(q.drivers).flatMap((d): DriverQuarter[] => { const one = readQuarter(d), id = text(d.driver_id); return one && id ? [{ ...one, driverId: id, name: text(d.name) ?? "Driver", on: d.on === true, photos: (Array.isArray(d.photos) ? d.photos : []).flatMap((x) => text(x) ?? []) }] : []; }) }] : []; }),
} : null);
export const decideProof = (d: DriverQuarter, approve: boolean, note: string) => tell("review_health_proof", { p_driver: d.driverId, p_quarter: d.quarter, p_sent_at: d.proof?.sentAt ?? null, p_approve: approve, p_note: note });
export const savePremium = (year: number, cents: number, source: string) => tell("save_health_premium", { p_year: year, p_cents: cents, p_source: source });

export interface OpsIncident extends MyIncident { driver: string; phone: string | null; hurt: string; care: boolean; police: boolean; place: string; details: string; others: string | null; photos: string[]; doing: string; log: { status: IncidentStatus; note: string | null; claim: string | null; by: string | null; at: string }[] }
const DOING = { stop: "On a stop for us", waiting: "Online, between stops", offline: "Not online" } as const;
export const readIncidentBoard = (v: unknown): { on: boolean; reports: OpsIncident[] } | null => (isRow(v) && typeof v.on === "boolean" ? { on: v.on, reports: rows(v.reports).flatMap((r): OpsIncident[] => {
  const id = text(r.id), at = text(r.happened_at), status = pick(r.status, ["new", "insurer", "closed"] as const), doing = pick(r.doing, ["stop", "waiting", "offline"] as const);
  return id && at && status && doing ? [{ id, at, title: happenedTitle(r.kind), status, claim: text(r.claim_number), driver: text(r.driver_name) ?? "Driver", phone: text(r.phone), hurt: ({ nobody: "Nobody hurt", me: "The driver is hurt", someone_else: "Someone else is hurt", both: "The driver and someone else are hurt" } as Record<string, string>)[text(r.hurt) ?? ""] ?? "Not said", care: r.care === true, police: r.police === true, place: text(r.place) ?? "", details: text(r.details) ?? "", others: text(r.others),
    photos: (Array.isArray(r.photos) ? r.photos : []).flatMap((x) => text(x) ?? []), doing: DOING[doing], log: rows(r.log).flatMap((l) => { const s = pick(l.status, ["new", "insurer", "closed"] as const), when = text(l.at); return s && when ? [{ status: s, note: text(l.note), claim: text(l.claim_number), by: text(l.by), at: when }] : []; }) }] : [];
}) } : null);
export const updateIncident = (id: string, status: IncidentStatus, claim: string, note: string) => tell("update_incident", { p_id: id, p_status: status, p_claim: claim, p_note: note });
