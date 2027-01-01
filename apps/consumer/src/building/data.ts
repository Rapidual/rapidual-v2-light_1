import { hand, toCsv } from "@/admin/sameday/export";
import { ask, tell } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);

// ── The desk ──
export interface MyBuilding { id: string; name: string; line1: string; city: string; driverNote: string | null }
export const readBuildings = (v: unknown): MyBuilding[] | null => (Array.isArray(v) ? rows(v).flatMap((b) => { const id = text(b.id), name = text(b.name); return id && name ? [{ id, name, line1: text(b.line1) ?? "", city: text(b.city) ?? "", driverNote: text(b.driver_note) }] : []; }) : null);
export const fetchMyBuildings = () => ask("my_buildings", readBuildings);

export type DeskEvent = "from_home" | "to_driver" | "from_driver" | "to_home";
export type DeskKind = "pickup" | "return" | "store";
export type DeskState = "planned" | "coming" | "here" | "done" | "problem";
export interface DeskStop { id: string; unit: string | null; kind: DeskKind; state: DeskState; from: string | null; by: string | null; bags: number | null; driver: string | null; spot: string | null; spotCode: string | null; handoffs: Partial<Record<DeskEvent, { bags: number; at: string }>> }
export interface DeskDay { day: string; today: string; stops: DeskStop[] }
const EVENTS: readonly DeskEvent[] = ["from_home", "to_driver", "from_driver", "to_home"];
export function readDay(v: unknown): DeskDay | null {
  if (!isRow(v) || !Array.isArray(v.stops)) return null;
  const day = text(v.day), today = text(v.today);
  if (!day || !today) return null;
  return { day, today, stops: rows(v.stops).flatMap((s): DeskStop[] => {
    const id = text(s.id), kind = (["pickup", "return", "store"] as const).find((k) => k === s.kind), state = (["planned", "coming", "here", "done", "problem"] as const).find((k) => k === s.state);
    if (!id || !kind || !state) return [];
    const h = isRow(s.handoffs) ? s.handoffs : {}, handoffs: DeskStop["handoffs"] = {};
    for (const e of EVENTS) { const x = h[e]; if (isRow(x) && num(x.bags) !== null && text(x.at)) handoffs[e] = { bags: num(x.bags)!, at: text(x.at)! }; }
    return [{ id, kind, state, unit: text(s.unit), from: text(s.from), by: text(s.by), bags: num(s.bags), driver: text(s.driver), spot: text(s.spot), spotCode: text(s.spot_code), handoffs }];
  }) };
}
export const fetchDay = (building: string, day: string) => ask("desk_day", readDay, { p_building: building, p_day: day });
export const recordDesk = (building: string, stop: string, event: DeskEvent, bags: number) => tell("desk_record", { p_building: building, p_stop: stop, p_event: event, p_bags: bags });
export const undoDesk = (building: string, stop: string, event: DeskEvent) => tell("desk_undo", { p_building: building, p_stop: stop, p_event: event });
export const saveSpot = (building: string, stop: string, spot: string, code: string) => tell("desk_spot", { p_building: building, p_stop: stop, p_spot: spot.trim(), p_code: code.trim() || null });

/** The two steps for each kind, in order: into the desk, then out of it. */
export const steps = (kind: DeskKind): readonly [DeskEvent, DeskEvent] => (kind === "pickup" ? ["from_home", "to_driver"] : ["from_driver", "to_home"]);
export const nextStep = (s: DeskStop): DeskEvent | null => steps(s.kind).find((e) => !s.handoffs[e]) ?? null;
/** At the desk right now: taken in, and not handed on. */
export const atDesk = (s: DeskStop): boolean => { const [into, out] = steps(s.kind); return Boolean(s.handoffs[into]) && !s.handoffs[out]; };

// ── The report ──
export interface Report {
  name: string; from: string; to: string; few: false; homes: number | null; homesEver: number; units: number | null; pickups: number; returns: number; stores: number; bags: number; stops: number; visits: number; desk: number;
  code: string | null; codeUses: number | null; codePaid: number | null; trips: number; waiting: number; miles: number | null; co2Kg: number | null; measured: boolean;
}
export type ReportAnswer = Report | { few: true; name: string; needs: number };
export function readReport(v: unknown): ReportAnswer | null {
  if (!isRow(v)) return null;
  const name = text(v.name);
  if (!name) return null;
  if (v.few === true) return { few: true, name, needs: num(v.needs) ?? 3 };
  const n = [v.homes_ever, v.pickups, v.returns, v.stores, v.bags, v.stops, v.visits, v.desk, v.trips, v.trips_waiting].map(num), from = text(v.from), to = text(v.to);
  if (n.some((x) => x === null) || !from || !to) return null;
  const [homesEver, pickups, returns, stores, bags, stops, visits, desk, trips, waiting] = n as number[];
  return { few: false, name, from, to, homes: num(v.homes), homesEver: homesEver!, units: num(v.units), pickups: pickups!, returns: returns!, stores: stores!, bags: bags!, stops: stops!, visits: visits!, desk: desk!, code: text(v.code), codeUses: num(v.code_uses), codePaid: num(v.code_paid), trips: trips!, waiting: waiting!, miles: num(v.miles), co2Kg: num(v.co2_kg), measured: v.measured === true };
}
export const fetchReport = (building: string, from: string, to: string) => ask("building_report", readReport, { p_building: building, p_from: from, p_to: to });
/** What the building can say about it, in words that hold up. */
export function co2Words(r: Report): string {
  if (!r.measured) return "Coming soon. We measure miles once our plant's address is set.";
  if (r.trips === 0) return "No shared trips yet.";
  if (r.miles === null) return "Not measured yet. Check tomorrow.";
  return r.miles > 0 ? `${r.miles} miles not driven, about ${Math.round((r.co2Kg ?? 0) * 2.20462)} lb of CO₂` : "Sharing trips didn't save miles this time.";
}
/** Null when it was handed over. Otherwise, what to say. */
export async function exportReport(r: Report): Promise<string | null> {
  const row = (measure: string, value: string | number | null, how: string) => ({ measure, value: value ?? "not available", how_it_is_counted: how });
  try {
    await hand(`building-report-${r.from}-to-${r.to}.csv`, toCsv([
      row("Building", r.name, ""), row("From", r.from, ""), row("To", r.to, ""),
      row("Homes using Rapidual in this period", r.homes, "Homes with a finished stop. Not shown under 3"), row("Homes that have ever used it", r.homesEver, "Homes with a finished stop, ever"), row("Units in the building", r.units, "As given to us"),
      row("Laundry pickups", r.pickups, "Finished stops"), row("Laundry returns", r.returns, "Finished stops"), row("Store deliveries", r.stores, "Finished stops"), row("Bags picked up", r.bags, "WashHQ's count when there is one"),
      row("Driver visits", r.visits, "One driver on one day is one visit"), row("Handled by the front desk", r.desk, "Recorded by the desk"),
      row("Shared trips", r.trips, "Days one driver did laundry and store stops together, with this building on the route"), row("Shared trips not measured yet", r.waiting, ""),
      row("Miles not driven", r.miles, "Measured on real roads. This building's part, by its share of the day's stops"), row("CO2 not released, kg", r.co2Kg, "400 grams a mile, US EPA"),
      ...(r.code ? [row(`Code ${r.code}, used`, r.codeUses, "Booked with it"), row(`Code ${r.code}, paid orders`, r.codePaid, "Paid laundry orders")] : []),
    ]));
    return null;
  } catch {
    return "The file didn't open. Try again.";
  }
}

// ── Ops ──
export interface Person { id: string; name: string | null; email: string }
export interface Miscount { stopId: string; unit: string | null; day: string; theirs: number; ours: number | null }
export interface Building { id: string; name: string; line1: string; city: string; zip: string; units: number | null; code: string | null; driverNote: string | null; active: boolean; addresses: number; people: Person[]; counts: Miscount[] }
export interface Buildings { on: boolean; buildings: Building[] }
export function readAll(v: unknown): Buildings | null {
  if (!isRow(v) || typeof v.on !== "boolean" || !Array.isArray(v.buildings)) return null;
  return { on: v.on, buildings: rows(v.buildings).flatMap((b): Building[] => {
    const id = text(b.id), name = text(b.name);
    return id && name ? [{ id, name, line1: text(b.line1) ?? "", city: text(b.city) ?? "", zip: text(b.zip) ?? "", units: num(b.units), code: text(b.code), driverNote: text(b.driver_note), active: b.active === true, addresses: num(b.addresses) ?? 0,
      people: rows(b.people).flatMap((p) => { const pid = text(p.id), email = text(p.email); return pid && email ? [{ id: pid, email, name: text(p.name) }] : []; }),
      counts: rows(b.counts).flatMap((c) => { const stopId = text(c.stop_id), day = text(c.day), theirs = num(c.theirs); return stopId && day && theirs !== null ? [{ stopId, day, theirs, ours: num(c.ours), unit: text(c.unit) }] : []; }) }] : [];
  }) };
}
export const fetchAll = () => ask("admin_buildings", readAll);
export interface BuildingForm { name: string; line1: string; city: string; zip: string; units: string; code: string; driverNote: string; active: boolean }
export const saveBuilding = (id: string | null, f: BuildingForm) => tell("save_building", { p_id: id, p: { name: f.name.trim(), line1: f.line1.trim(), city: f.city.trim(), zip: f.zip.trim(), units: f.units.trim() ? Number(f.units.trim()) : null, code: f.code.trim() || null, driver_note: f.driverNote.trim() || null, active: f.active } });
export const setPerson = (building: string, email: string, on: boolean) => tell("set_building_person", { p_building: building, p_email: email.trim(), p_on: on });
