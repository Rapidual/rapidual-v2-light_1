/** Strongly typed view-models for the founder ops console. No secrets, no raw PII. */

export const PACIFIC = "America/Los_Angeles";
export const DAMAGE_CAP_CENTS = 10_000;
export const CARE_WINDOW_HOURS = 48;
export const ON_DEMAND_OPENS_MIN = 8 * 60;
export const ON_DEMAND_CLOSES_MIN = 20 * 60;
export const DEFAULT_CLOSED_DATES = [
  { date: "2026-12-25", name: "Christmas Day" },
  { date: "2027-01-01", name: "New Year's Day" },
] as const;

export type OpsRole = "admin" | "founder";

export type AuthFailure = {
  ok: false;
  status: 401 | 403;
  error: string;
};

export type AuthSuccess = {
  ok: true;
  userId: string;
  role: OpsRole;
};

export type AuthDecision = AuthSuccess | AuthFailure;

export type SlaRisk = "none" | "watch" | "breach";

export type LiveOrderKind = "laundry" | "retail" | "shop" | "on_demand";

export interface LiveOrderRow {
  id: string;
  kind: LiveOrderKind;
  status: string;
  zip: string | null;
  city: string | null;
  customerLabel: string;
  bags: number | null;
  scheduledFor: string | null;
  driverLabel: string | null;
  paymentStatus: string | null;
  slaRisk: SlaRisk;
  slaReason: string | null;
  createdAt: string;
}

export interface StatusCount {
  status: string;
  count: number;
}

export interface OnDemandWindowStatus {
  open: boolean;
  reason: "open" | "hours" | "closed_date" | "disabled";
  closedFor: string | null;
  localDate: string;
  localMinute: number;
  opens: string;
  closes: string;
  pilotZipCount: number;
  enabled: boolean;
}

export interface WashHqQueueHealth {
  atWashHq: number;
  counted: number;
  washing: number;
  ready: number;
  outForDelivery: number;
  stuckOverHours: number;
}

export interface DriverActivity {
  online: number;
  staleGps: number;
  drivers: Array<{
    id: string;
    label: string;
    seenAt: string | null;
    stale: boolean;
  }>;
}

export interface DispatchOverview {
  generatedAt: string;
  activeCount: number;
  byStatus: StatusCount[];
  slaWatch: number;
  slaBreach: number;
  orders: LiveOrderRow[];
  onDemand: OnDemandWindowStatus;
  washhq: WashHqQueueHealth;
  drivers: DriverActivity;
}

export type TriageKind = "problem_report" | "rewash" | "refund" | "damage_claim" | "ops_alert";

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface TriageItem {
  id: string;
  kind: TriageKind;
  source: "customer" | "ops";
  issue: string;
  details: string | null;
  status: string;
  customerLabel: string;
  orderId: string | null;
  askedCents: number | null;
  decidedCents: number | null;
  capCents: number;
  capRemainingCents: number | null;
  careWindowOpen: boolean | null;
  careWindowEndsAt: string | null;
  createdAt: string;
  checklist: ChecklistItem[];
}

export interface TriageQueue {
  openCount: number;
  items: TriageItem[];
}

export type FlagKind = "boolean" | "enum" | "readonly";

export interface FlagView {
  id: string;
  key: string;
  path: string | null;
  label: string;
  kind: FlagKind;
  highImpact: boolean;
  confirmPhrase: string | null;
  current: string | boolean | null;
  options: string[] | null;
  writable: boolean;
  note: string | null;
}

export interface FlagControlPlane {
  flags: FlagView[];
  stripeMode: "test" | "live" | "unset";
}

export interface FlagToggleRequest {
  key: string;
  path: string | null;
  value: boolean | string;
  confirm?: string | null;
}

export interface FlagTogglePlan {
  ok: true;
  key: string;
  path: string | null;
  nextValue: unknown;
  previous: unknown;
  highImpact: boolean;
  audit: FlagAuditRecord;
}

export interface FlagToggleReject {
  ok: false;
  status: 400 | 409;
  error: string;
}

export interface FlagAuditRecord {
  at: string;
  actorId: string;
  key: string;
  path: string | null;
  previous: unknown;
  next: unknown;
  highImpact: boolean;
}

export type HealthTone = "ok" | "warn" | "fail" | "unknown";

export interface HealthCheck {
  id: string;
  label: string;
  tone: HealthTone;
  detail: string;
}

export interface SystemHealth {
  generatedAt: string;
  migrationVersion: string | null;
  migrationStatus: HealthTone;
  checks: HealthCheck[];
}

export interface OpsSnapshot {
  generatedAt: string;
  dispatch: DispatchOverview;
  triage: TriageQueue;
  flags: FlagControlPlane;
  health: SystemHealth;
}

export interface RawOrder {
  id: string;
  stage?: string | null;
  status?: string | null;
  zip?: string | null;
  bag_count?: number | null;
  scheduled_for?: string | null;
  payment_status?: string | null;
  created_at?: string | null;
  user_id?: string | null;
  driver?: { name?: string | null } | null;
  rewash_of?: string | null;
}

export interface RawJob {
  id: string;
  mode?: string | null;
  state?: string | null;
  zip?: string | null;
  bags?: number | null;
  order_id?: string | null;
  driver_id?: string | null;
  search_started_at?: string | null;
  created_at?: string | null;
  user_id?: string | null;
}

export interface RawRetailOrder {
  id: string;
  status?: string | null;
  payment_status?: string | null;
  created_at?: string | null;
  user_id?: string | null;
}

export interface RawShopOrder {
  id: string;
  state?: string | null;
  zip?: string | null;
  payment_status?: string | null;
  created_at?: string | null;
  user_id?: string | null;
}

export interface RawBag {
  id: string;
  order_id?: string | null;
  custody?: string | null;
  custody_at?: string | null;
}

export interface RawDriverShift {
  driver_id: string;
  started_at?: string | null;
  ended_at?: string | null;
}

export interface RawDriverLocation {
  driver_id: string;
  seen_at?: string | null;
}

export interface RawProfile {
  id: string;
  full_name?: string | null;
  phone?: string | null;
  is_admin?: boolean | null;
  is_driver?: boolean | null;
}

export interface RawClaim {
  id: string;
  order_id?: string | null;
  retail_order_id?: string | null;
  user_id?: string | null;
  issue?: string | null;
  details?: string | null;
  status?: string | null;
  wants?: string | null;
  asked_cents?: number | null;
  decided_cents?: number | null;
  created_at?: string | null;
  resolved_at?: string | null;
}

export interface RawOpsAlert {
  id: string;
  kind?: string | null;
  issue?: string | null;
  details?: string | null;
  status?: string | null;
  order_id?: string | null;
  created_at?: string | null;
  customer_name?: string | null;
}

export interface RawAppSetting {
  key: string;
  value: unknown;
  updated_at?: string | null;
}

export interface RawStripeEvent {
  id: string;
  event_type?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface SnapshotInput {
  now: Date;
  orders: RawOrder[];
  jobs: RawJob[];
  retailOrders: RawRetailOrder[];
  shopOrders: RawShopOrder[];
  bags: RawBag[];
  shifts: RawDriverShift[];
  locations: RawDriverLocation[];
  profiles: RawProfile[];
  claims: RawClaim[];
  alerts: RawOpsAlert[];
  settings: RawAppSetting[];
  stripeEvents: RawStripeEvent[];
  migrationVersion: string | null;
  stripeSecretPrefix: "sk_test" | "sk_live" | "unset";
  functionReachability: Array<{ name: string; ok: boolean; detail: string }>;
  deliveredAtByOrder: Record<string, string>;
}
