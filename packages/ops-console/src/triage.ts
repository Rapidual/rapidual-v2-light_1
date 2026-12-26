import { REPORT_ISSUE_LABEL, isReportIssue } from "../../shared/src/reports.ts";
import { addHoursIso, hoursBetween } from "./clock.ts";
import { customerLabel, redactName } from "./redact.ts";
import { CARE_WINDOW_HOURS, DAMAGE_CAP_CENTS, type ChecklistItem, type RawClaim, type RawOpsAlert, type RawProfile, type SnapshotInput, type TriageItem, type TriageKind, type TriageQueue } from "./types.ts";

function kindForClaim(claim: RawClaim): TriageKind {
  if (claim.wants === "rewash") return "rewash";
  if (claim.wants === "refund") return "refund";
  if (claim.wants === "damage" || claim.issue === "damage") return "damage_claim";
  return "problem_report";
}

function issueLabel(issue: string | null | undefined): string {
  if (issue && isReportIssue(issue)) return REPORT_ISSUE_LABEL[issue];
  return issue?.trim() || "Something else";
}

function careWindow(orderId: string | null | undefined, deliveredAtByOrder: Record<string, string>, now: Date): {
  open: boolean | null;
  endsAt: string | null;
} {
  if (!orderId) return { open: null, endsAt: null };
  const home = deliveredAtByOrder[orderId];
  if (!home) return { open: null, endsAt: null };
  const endsAt = addHoursIso(home, CARE_WINDOW_HOURS);
  const hours = hoursBetween(home, now);
  if (hours == null || !endsAt) return { open: null, endsAt };
  return { open: hours < CARE_WINDOW_HOURS, endsAt };
}

function damagePaidOnOrder(claims: RawClaim[], orderId: string | null | undefined): number {
  if (!orderId) return 0;
  return claims
    .filter((claim) => claim.order_id === orderId && (claim.wants === "damage" || claim.issue === "damage"))
    .reduce((sum, claim) => sum + (claim.decided_cents ?? 0), 0);
}

function checklistFor(item: {
  kind: TriageKind;
  careWindowOpen: boolean | null;
  askedCents: number | null;
  decidedCents: number | null;
  capRemainingCents: number | null;
  status: string;
}): ChecklistItem[] {
  if (item.kind === "rewash") {
    return [
      { id: "window", label: "Confirm the 48-hour care window is still open", done: item.careWindowOpen === true },
      { id: "photos", label: "Review the customer photos and notes", done: false },
      { id: "book", label: "Book the free rewash on a real route day", done: item.status === "resolved" },
      { id: "close", label: "Close the report after the rewash is booked", done: item.status === "resolved" },
    ];
  }
  if (item.kind === "refund") {
    return [
      { id: "window", label: "Confirm the 48-hour care window is still open", done: item.careWindowOpen === true },
      { id: "amount", label: "Match the refund to the amount charged", done: item.decidedCents != null },
      { id: "send", label: "Send the refund through the existing admin refund path", done: item.status === "resolved" },
      { id: "close", label: "Close the report after Stripe confirms", done: item.status === "resolved" },
    ];
  }
  if (item.kind === "damage_claim") {
    const withinCap = item.askedCents == null || item.askedCents <= DAMAGE_CAP_CENTS;
    return [
      { id: "photos", label: "Review damage photos and the item named", done: false },
      { id: "cap", label: "Keep the payout at or under $100 for this order", done: withinCap && (item.capRemainingCents ?? DAMAGE_CAP_CENTS) >= 0 },
      { id: "decide", label: "Record the decided amount, which may be less than asked", done: item.decidedCents != null },
      { id: "close", label: "Close the claim after the payout or a written answer", done: item.status === "resolved" },
    ];
  }
  if (item.kind === "ops_alert") {
    return [
      { id: "read", label: "Read the alert details and the related order", done: false },
      { id: "act", label: "Fix the live issue or confirm it already cleared", done: item.status === "resolved" },
      { id: "close", label: "Mark the alert resolved", done: item.status === "resolved" },
    ];
  }
  return [
    { id: "read", label: "Read the customer report and any photo", done: false },
    { id: "order", label: "Open the related order and bag custody", done: false },
    { id: "reply", label: "Answer the customer in the existing admin tools", done: item.status === "resolved" },
    { id: "close", label: "Mark the report resolved", done: item.status === "resolved" },
  ];
}

function fromClaim(
  claim: RawClaim,
  profiles: Map<string, RawProfile>,
  claims: RawClaim[],
  deliveredAtByOrder: Record<string, string>,
  now: Date,
): TriageItem {
  const kind = kindForClaim(claim);
  const window = careWindow(claim.order_id, deliveredAtByOrder, now);
  const paid = damagePaidOnOrder(claims, claim.order_id);
  const remaining = kind === "damage_claim" ? Math.max(0, DAMAGE_CAP_CENTS - paid) : null;
  const item: TriageItem = {
    id: claim.id,
    kind,
    source: "customer",
    issue: issueLabel(claim.issue),
    details: claim.details ?? null,
    status: claim.status ?? "open",
    customerLabel: customerLabel(claim.user_id ? profiles.get(claim.user_id) : null, claim.user_id),
    orderId: claim.order_id ?? claim.retail_order_id ?? null,
    askedCents: claim.asked_cents ?? null,
    decidedCents: claim.decided_cents ?? null,
    capCents: DAMAGE_CAP_CENTS,
    capRemainingCents: remaining,
    careWindowOpen: kind === "rewash" || kind === "refund" ? window.open : null,
    careWindowEndsAt: kind === "rewash" || kind === "refund" ? window.endsAt : null,
    createdAt: claim.created_at ?? now.toISOString(),
    checklist: [],
  };
  item.checklist = checklistFor(item);
  return item;
}

function fromAlert(alert: RawOpsAlert, now: Date): TriageItem {
  const item: TriageItem = {
    id: alert.id,
    kind: "ops_alert",
    source: "ops",
    issue: alert.kind ?? alert.issue ?? "ops",
    details: alert.details ?? null,
    status: alert.status ?? "open",
    customerLabel: redactName(alert.customer_name) === "Customer" ? "Ops" : redactName(alert.customer_name),
    orderId: alert.order_id ?? null,
    askedCents: null,
    decidedCents: null,
    capCents: DAMAGE_CAP_CENTS,
    capRemainingCents: null,
    careWindowOpen: null,
    careWindowEndsAt: null,
    createdAt: alert.created_at ?? now.toISOString(),
    checklist: [],
  };
  item.checklist = checklistFor(item);
  return item;
}

export function buildTriageQueue(input: SnapshotInput): TriageQueue {
  const profiles = new Map(input.profiles.map((row) => [row.id, row]));
  const openClaims = input.claims.filter((claim) => (claim.status ?? "open") !== "resolved");
  const openAlerts = input.alerts.filter((alert) => (alert.status ?? "open") !== "resolved");
  const items = [
    ...openClaims.map((claim) => fromClaim(claim, profiles, input.claims, input.deliveredAtByOrder, input.now)),
    ...openAlerts.map((alert) => fromAlert(alert, input.now)),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { openCount: items.length, items };
}
