import { clockLabel, longDayLabel } from "@rapidual/shared";
import { spokenDollars, spokenTipCount } from "./money";

export type TipVisualStatus = "charged" | "pending" | "not_charged";

export interface EarningTip {
  orderId: string;
  city: string | null;
  status: TipVisualStatus;
  chargedCents: number;
  pendingCents: number;
  displayCents: number;
  chargedAt: string | null;
  routeDate: string | null;
  note: string | null;
  detail: string | null;
  stopKind: string;
  seq: number;
}

export interface EarningStop {
  stopId: string;
  seq: number;
  kind: string;
  place: string | null;
  stopStatus: string;
  orderId: string | null;
  tipStatus: TipVisualStatus | "none";
  amountCents: number;
  note: string | null;
  detail: string | null;
}

export interface EarningDay {
  serviceDate: string;
  stopsCompleted: number;
  tipsChargedCents: number;
  tipsPendingCents: number;
  tipsChargedCount: number;
  tipsPendingCount: number;
  tips: EarningTip[];
  stops: EarningStop[];
}

export interface EarningsReport {
  attribution: string;
  from: string;
  to: string;
  days: EarningDay[];
}

export const FAILED_TIP_DETAIL = "Tip didn't go through";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function intField(row: Record<string, unknown>, key: string): number | null {
  const value = row[key];
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value)) return Number(value);
  return null;
}

function textField(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (value == null) return null;
  return typeof value === "string" ? value : null;
}

function tipStatus(value: unknown): TipVisualStatus | null {
  if (value === "charged" || value === "pending" || value === "not_charged") return value;
  return null;
}

function parseTip(value: unknown): EarningTip | null {
  if (!isRecord(value)) return null;
  const status = tipStatus(value.status);
  const orderId = textField(value, "order_id");
  const chargedCents = intField(value, "charged_cents");
  const pendingCents = intField(value, "pending_cents");
  const displayCents = intField(value, "display_cents");
  const seq = intField(value, "seq");
  if (!status || !orderId || chargedCents == null || pendingCents == null || displayCents == null || seq == null) return null;
  const city = textField(value, "city");
  if (value.city != null && city == null) return null;
  return {
    orderId,
    city,
    status,
    chargedCents,
    pendingCents,
    displayCents,
    chargedAt: textField(value, "charged_at"),
    routeDate: textField(value, "route_date"),
    note: textField(value, "note"),
    detail: textField(value, "detail"),
    stopKind: textField(value, "stop_kind") ?? "",
    seq,
  };
}

function parseStop(value: unknown): EarningStop | null {
  if (!isRecord(value)) return null;
  const stopId = textField(value, "stop_id");
  const seq = intField(value, "seq");
  const kind = textField(value, "kind");
  const amount = intField(value, "amount_cents");
  const rawStatus = value.tip_status;
  const tipStatusValue = rawStatus === "none" ? "none" : tipStatus(rawStatus);
  if (!stopId || seq == null || !kind || amount == null || !tipStatusValue) return null;
  return {
    stopId,
    seq,
    kind,
    place: textField(value, "place"),
    stopStatus: textField(value, "stop_status") ?? "",
    orderId: textField(value, "order_id"),
    tipStatus: tipStatusValue,
    amountCents: amount,
    note: textField(value, "note"),
    detail: textField(value, "detail"),
  };
}

function parseDay(value: unknown): EarningDay | null {
  if (!isRecord(value)) return null;
  const serviceDate = textField(value, "service_date");
  const stopsCompleted = intField(value, "stops_completed");
  const tipsChargedCents = intField(value, "tips_charged_cents");
  const tipsPendingCents = intField(value, "tips_pending_cents");
  const tipsChargedCount = intField(value, "tips_charged_count");
  const tipsPendingCount = intField(value, "tips_pending_count");
  if (
    !serviceDate ||
    stopsCompleted == null ||
    tipsChargedCents == null ||
    tipsPendingCents == null ||
    tipsChargedCount == null ||
    tipsPendingCount == null ||
    !Array.isArray(value.tips) ||
    !Array.isArray(value.stops)
  ) {
    return null;
  }
  const tips: EarningTip[] = [];
  for (const tip of value.tips) {
    const parsed = parseTip(tip);
    if (!parsed) return null;
    tips.push(parsed);
  }
  const stops: EarningStop[] = [];
  for (const stop of value.stops) {
    const parsed = parseStop(stop);
    if (!parsed) return null;
    stops.push(parsed);
  }
  return {
    serviceDate,
    stopsCompleted,
    tipsChargedCents,
    tipsPendingCents,
    tipsChargedCount,
    tipsPendingCount,
    tips,
    stops,
  };
}

/** "1 stop completed". */
export const stopsDone = (n: number): string => `${n} ${n === 1 ? "stop" : "stops"} completed`;

export function parseEarnings(value: unknown): EarningsReport | null {
  if (!isRecord(value)) return null;
  const attribution = textField(value, "attribution");
  const from = textField(value, "from");
  const to = textField(value, "to");
  if (!attribution || !from || !to || !Array.isArray(value.days)) return null;
  const days: EarningDay[] = [];
  for (const day of value.days) {
    const parsed = parseDay(day);
    if (!parsed) return null;
    days.push(parsed);
  }
  return { attribution, from, to, days };
}

export function sumCharged(report: EarningsReport): number {
  return report.days.reduce((sum, day) => sum + day.tipsChargedCents, 0);
}

export function sumPending(report: EarningsReport): number {
  return report.days.reduce((sum, day) => sum + day.tipsPendingCents, 0);
}

export function sumStops(report: EarningsReport): number {
  return report.days.reduce((sum, day) => sum + day.stopsCompleted, 0);
}

/** Failed rows stay visible but never add to a total, even if display_cents is set. */
export function chargedCentsOf(tips: EarningTip[]): number {
  return tips.reduce((sum, tip) => sum + (tip.status === "charged" ? tip.chargedCents : 0), 0);
}

export function pendingCentsOf(tips: EarningTip[]): number {
  return tips.reduce((sum, tip) => sum + (tip.status === "pending" ? tip.pendingCents : 0), 0);
}

export function tipsInReport(report: EarningsReport): EarningTip[] {
  return report.days.flatMap((day) => day.tips);
}

export function stopKindTitle(kind: string): string {
  switch (kind) {
    case "laundry_pickup":
      return "Laundry pickup";
    case "laundry_return":
    case "redeliver":
      return "Laundry return";
    case "retail_store_pickup":
      return "Store pickup";
    case "retail_dropoff":
    case "parcel":
      return "Retail drop-off";
    default:
      return kind.replaceAll("_", " ");
  }
}

export function tipAccessibilityLabel(tip: EarningTip): string {
  const place = tip.city ? `, ${tip.city}` : "";
  if (tip.status === "not_charged") {
    return `Tip${place}, not charged. ${tip.detail ?? FAILED_TIP_DETAIL}`;
  }
  const time = tip.chargedAt ? `, ${clockLabel(tip.chargedAt)}` : "";
  if (tip.status === "pending") {
    return `Tip${place}${time}, pending, ${spokenDollars(tip.pendingCents)}`;
  }
  const note = tip.note ? `. ${tip.note}` : "";
  return `Tip${place}${time}, charged, ${spokenDollars(tip.chargedCents)}${note}`;
}

export function stopAccessibilityLabel(stop: EarningStop): string {
  const place = stop.place ? `, ${stop.place}` : "";
  const name = stopKindTitle(stop.kind);
  if (stop.tipStatus === "not_charged") {
    return `Stop ${stop.seq}, ${name}${place}, not charged. ${stop.detail ?? FAILED_TIP_DETAIL}`;
  }
  if (stop.tipStatus === "none" || stop.amountCents === 0) {
    return `Stop ${stop.seq}, ${name}${place}, no tip`;
  }
  const word = stop.tipStatus === "pending" ? "pending" : "charged";
  return `Stop ${stop.seq}, ${name}${place}, ${word}, ${spokenDollars(stop.amountCents)}`;
}

export function routeDayAccessibilityLabel(day: EarningDay, today: string): string {
  const when = longDayLabel(day.serviceDate);
  const todayBit = day.serviceDate === today ? ", today" : "";
  const pending = day.tipsPendingCents > 0 ? `, ${spokenDollars(day.tipsPendingCents)} pending` : "";
  const per = tipsPerStopSpeech(day.tipsChargedCents, day.stopsCompleted);
  const perBit = per ? `, ${per}` : "";
  return `${when}${todayBit}, ${stopsDone(day.stopsCompleted)}, ${spokenDollars(day.tipsChargedCents)} charged${pending}${perBit}`;
}

export function tipsPerStopCents(chargedCents: number, stops: number): number | null {
  if (stops <= 0) return null;
  return Math.round(chargedCents / stops);
}

function tipsPerStopSpeech(chargedCents: number, stops: number): string | null {
  const per = tipsPerStopCents(chargedCents, stops);
  if (per == null) return null;
  return `${spokenDollars(per)} in tips per stop`;
}

export function heroAccessibilityLabel(eyebrow: string, cents: number, count: number): string {
  return `${eyebrow}, ${spokenDollars(cents)}, ${spokenTipCount(count)}`;
}

export function pendingAccessibilityLabel(cents: number, count: number): string {
  return `${spokenDollars(cents)} pending, ${spokenTipCount(count)}. Not charged yet.`;
}
