/**
 * Routing API contract v1. docs/routing-api.md is the prose promise.
 * Additive fields are allowed. Removing or renaming a field is a new version.
 */
import type {
  DailyReplayReport,
  DayScore,
  DueBackItem,
  InsertionCandidate,
  LatLng,
  LiveRoute,
  RankedOffer,
  ReplayReport,
  RoutePlan,
  RoutingStop,
  Vehicle,
} from "./types.ts";
import type { ReoptTrigger } from "./reoptimize.ts";
import type { EtaErrorReport, EtaModel } from "./eta.ts";
import type { RouteSustainability } from "./sustainability.ts";
import type { CarbonTelemetry } from "./carbon.ts";
import type { DispatchDriver, DispatchResult } from "./dispatch.ts";
import type { PickupEtaReason } from "./quote.ts";
import type { OpsAlertKind } from "./opsAlerts.ts";
import type { NewportDec31Plan } from "./newport.ts";
import type { RoutingPreflightReport } from "./preflight.ts";
import type { DueBackGroup, IntakeAdmission, IntakeDay, IntakeHeld, IntakePickup } from "./intake.ts";
import type { CapacityReport, CapacityVolumeInput } from "./capacity.ts";
import type { Disruption, RecoverResult, RecoveryDriver, RecoveryStop } from "./recovery.ts";
import type {
  OnDemandPayRates,
  OptimalShiftPlan,
  OrderEconomics,
  OrderMoney,
  Prop22Rates,
  RouteEconomics,
  UnitEconomicsReport,
} from "./economics.ts";
import type {
  DensityBenchmark,
  DensityDemand,
  DensityDemandKind,
  DensityDriver,
  DensityQuote,
  DensityWindowQuote,
  ZipDensitySnapshot,
} from "./density.ts";

export const ROUTING_API_VERSION = "routing.v1" as const;

export type CustomerMetrics = "coming_soon" | "ready";

export interface OptimizeDriverRouteRequest {
  driver_id: string;
  service_date: string;
  persist?: boolean;
  stops?: RoutingStop[];
  vehicle?: Vehicle;
}

export interface OptimizeDriverRouteResponse {
  contract: typeof ROUTING_API_VERSION;
  plan: RoutePlan;
  customer_metrics: CustomerMetrics;
  persisted: boolean;
}

export interface RankRouteInsertionRequest {
  candidate: InsertionCandidate;
  routes?: LiveRoute[];
  /** Used to load assigned stops when routes are omitted. Ranking stays off while the flag is false. */
  service_date?: string;
}

export interface RankRouteInsertionResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  offers: RankedOffer[];
  reason: string;
  /** Always false in v1. Ranking never creates a driver offer. */
  offers_created: false;
}

export interface ReplayRouteDayRequest {
  fixture?: "oc-pilot-day" | "newport-dec-31";
  service_date?: string;
  /** Omit or leave empty with service_date to load that day's hosted stops. */
  stops?: RoutingStop[];
  vehicle?: Vehicle;
}

export interface ReplayRouteDayResponse extends ReplayReport {
  contract: typeof ROUTING_API_VERSION;
  persisted: false;
  /** Present when service_date is sent. Fixture numbers inside are labeled fixture. */
  daily?: DailyReplayReport;
  /** Present when fixture is newport-dec-31. Fixture numbers, not hosted bookings. */
  newport?: NewportDec31Plan;
}

export type { NewportDec31Plan };

/** Drive mode. Added in routing.v1; existing optimize fields are unchanged. */
export interface ReoptimizeDriverRouteRequest {
  driver_id: string;
  service_date: string;
  trigger: ReoptTrigger;
  now_min: number;
  current_stop_id?: string | null;
  origin?: LatLng | null;
  cached_plan?: RoutePlan | null;
  offline?: boolean;
  persist?: boolean;
  /** Admin only. A driver caller ignores this and the function loads stops from the database. */
  stops?: RoutingStop[];
  /** Admin only. A driver caller ignores this. */
  vehicle?: Vehicle;
}

export interface ReoptimizeDriverRouteResponse {
  contract: typeof ROUTING_API_VERSION;
  plan: RoutePlan;
  customer_metrics: CustomerMetrics;
  persisted: boolean;
  trigger: ReoptTrigger;
  kept_current: boolean;
  reordered: boolean;
  offline: boolean;
  stable_etas: number;
  remaining_ids: string[];
}

export interface LearnEtaCorrectionsRequest {
  persist?: boolean;
  /** Use labeled fixture observations only when no hosted completed stop can be learned. */
  use_fixture?: boolean;
}

export interface LearnEtaCorrectionsResponse {
  contract: typeof ROUTING_API_VERSION;
  model: EtaModel;
  report: EtaErrorReport;
  hosted_samples: number;
  min_samples: number;
  learner_ready: boolean;
  persisted: boolean;
  customer_metrics: CustomerMetrics;
}

export interface RecordStopEvent {
  stop_id: string;
  kind: "arrive" | "depart";
  source: "geofence" | "tap";
  client_event_id: string;
  observed_at: string;
  lat?: number;
  lng?: number;
  queued?: boolean;
}

export interface RecordStopEventRequest {
  driver_id: string;
  events?: RecordStopEvent[];
  stop_id?: string;
  kind?: "arrive" | "depart";
  source?: "geofence" | "tap";
  client_event_id?: string;
  observed_at?: string;
  lat?: number;
  lng?: number;
  queued?: boolean;
}

export interface RecordStopEventResult {
  stop_id: string;
  ok: boolean;
  reason: string;
  arrived_at: string | null;
  departed_at: string | null;
  idempotent: boolean;
}

export interface RecordStopEventResponse {
  contract: typeof ROUTING_API_VERSION;
  results: RecordStopEventResult[];
  hosted_samples: number;
  min_samples: number;
  learner_ready: boolean;
  learner_persisted: boolean;
  geofence_m: number;
}

export interface DispatchDriverDayRequest {
  service_date: string;
  drivers: DispatchDriver[];
  stops?: RoutingStop[];
  intake_bags?: number;
  persist?: boolean;
}

export interface DispatchDriverDayResponse extends DispatchResult {
  contract: typeof ROUTING_API_VERSION;
  persisted: boolean;
  assignments_written: false;
  offers_created: false;
  customer_metrics: CustomerMetrics;
}

export interface RouteSustainabilityRequest {
  service_date?: string;
  fixture?: string;
  persist?: boolean;
  vehicle?: Vehicle;
}

export interface RouteSustainabilityResponse {
  contract: typeof ROUTING_API_VERSION;
  serviceDate?: string;
  source: "hosted" | "fixture";
  fixture: boolean;
  persisted: boolean;
  customer_metrics: CustomerMetrics;
  customerMilesSaved: number | null;
  customerCo2Kg: number | null;
  combinedMiles?: number | null;
  milesSaved?: number | null;
  co2Kg?: number | null;
  routes: RouteSustainability[];
  fixtureReport: RouteSustainability;
  gap?: string;
}

export interface CarbonTelemetryRequest {
  service_date?: string;
  fixture?: string;
  persist?: boolean;
  vehicle?: Vehicle;
}

export interface CarbonHomeSnapshot {
  customer_metrics: CustomerMetrics;
  enabled: boolean;
  depot_configured: boolean;
  miles_saved: number | null;
  co2_kg: number | null;
  orders_measured: number;
  as_of: string | null;
  factor: { key: string; value: number; unit: string; source: string; source_url: string };
}

export interface CarbonTelemetryResponse {
  contract: typeof ROUTING_API_VERSION;
  serviceDate?: string;
  source: "hosted" | "fixture";
  fixture: boolean;
  persisted: boolean;
  enabled: boolean;
  customer_metrics: CustomerMetrics;
  customerMilesSaved: number | null;
  customerCo2Kg: number | null;
  combinedMiles?: number | null;
  soloMiles?: number | null;
  milesSaved?: number | null;
  co2Kg?: number | null;
  routes: CarbonTelemetry[];
  fixtureReport: CarbonTelemetry;
  gap?: string;
}

export interface QuotePickupEtaRequest {
  /** Signed-in customer's own address. Required unless an admin sends zip, lat, and lng. */
  address_id?: string;
  zip?: string;
  lat?: number;
  lng?: number;
}

export interface QuoteScheduledWindow {
  serviceDate: string;
  label: string;
  startsAt: string;
  endsAt: string;
  routeId: string;
  routeName: string;
  returnDate: string;
  returnClosed: string | null;
}

export interface QuotePickupEtaResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  offers_created: false;
  zip: string | null;
  inPilotArea: boolean;
  city: string | null;
  closedFor: string | null;
  onDemand: {
    open: boolean;
    reason: string;
    opensAt: string | null;
    closedFor: string | null;
    opens: string;
    closes: string;
  };
  scheduled: {
    days: number[];
    start: string;
    end: string;
    windows: QuoteScheduledWindow[];
  };
  /** Whole minutes, rounded up from Mapbox seconds. Null unless pickupEtaSource is mapbox. */
  pickupEtaMin: number | null;
  pickupEtaSeconds: number | null;
  pickupEtaMeters: number | null;
  pickupEtaSource: "mapbox" | null;
  pickupEtaReason: PickupEtaReason;
  pickupEtaBasis: "nearest_online_driver" | null;
  matrixSource: "mapbox" | "fallback" | "none";
  cached: boolean;
  driversConsidered: number;
}

export type { OpsAlertKind };

export interface ScanOpsAlertsRequest {
  persist?: boolean;
  resolved?: boolean;
}

export interface OpsAlertRow {
  id: string;
  fingerprint: string;
  kind: OpsAlertKind;
  issue: "late" | "other";
  details: string;
  status: "open" | "resolved";
  resolved_at: string | null;
  order_id: string | null;
  retail_order_id: string | null;
  shop_order_id: string | null;
  stop_id: string | null;
  driver_id: string | null;
  customer_name: string;
  created_at: string;
}

export interface ScanOpsAlertsResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  auto_scan: false;
  persisted: boolean;
  offers_created: false;
  open: number;
  written: number;
  reports_rpc: "problem_reports";
  structured_rpc: "admin_reports";
  alerts: OpsAlertRow[];
}

export interface ScheduleWashhqIntakeRequest {
  /** Inclusive pickup-date range used when pickups are omitted. */
  from_date?: string;
  to_date?: string;
  /** When set, the response includes due-back order for laundry returns on this date. */
  service_date?: string;
  intake_bags?: number;
  pickups?: IntakePickup[];
  returns?: RoutingStop[];
  /** When set with service_date, the response includes that driver's plan with due-back order. */
  driver_id?: string;
  stops?: RoutingStop[];
  vehicle?: Vehicle;
  persist?: boolean;
}

export interface ScheduleWashhqIntakeResponse {
  contract: typeof ROUTING_API_VERSION;
  intakeBags: number;
  days: IntakeDay[];
  admissions: IntakeAdmission[];
  held: IntakeHeld[];
  waiting: IntakeHeld[];
  dueBack: DueBackGroup[];
  /** Returns due on service_date, earliest due-back first. Empty when service_date is omitted. */
  dueBackOrder: DueBackItem[];
  plan: RoutePlan | null;
  persisted: false;
  offers_created: false;
  customer_metrics: CustomerMetrics;
}

export interface SimulateCapacityRequest {
  fixture?: "oc-pilot-volume";
  service_date?: string;
  volume?: CapacityVolumeInput[];
  vehicle?: Vehicle;
  intake_bags?: number;
  min_on_time_pct?: number;
  max_drivers?: number;
}

export interface SimulateCapacityResponse extends CapacityReport {
  contract: typeof ROUTING_API_VERSION;
  persisted: false;
  assignments_written: false;
  offers_created: false;
  customer_metrics: CustomerMetrics;
  /** Present on a hosted service date. Every number inside is a fixture result. */
  fixtureReport?: CapacityReport;
}

export interface PlanCorouteRequest {
  fixture?: "coroute-day";
  benchmark?: boolean;
  service_date?: string;
  driver_id?: string;
  stops?: RoutingStop[];
  vehicle?: Vehicle;
}

export interface PlanCorouteResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  reason?: string;
  plan?: RoutePlan | null;
  held?: { stopId: string; reason: string }[];
  persisted: false;
  offers_created: false;
  customer_metrics?: CustomerMetrics;
  fixture?: boolean;
  benchmark?: import("./coRoute.ts").CoRouteBenchmark;
}

export interface PlanCapacityRouteRequest {
  fixture?: "capacity-day";
  benchmark?: boolean;
  service_date?: string;
  driver_id?: string;
  stops?: RoutingStop[];
  vehicle?: Vehicle;
  now_min?: number;
}

export interface PlanCapacityRouteResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  reason?: string;
  plan?: RoutePlan | null;
  held?: { stopId: string; reason: string }[];
  splits?: import("./splitOrder.ts").SplitDecision[];
  persisted: false;
  offers_created: false;
  customer_metrics?: CustomerMetrics;
  fixture?: boolean;
  benchmark?: Omit<import("./capacityRoute.ts").CapacityRouteBenchmark, "plan">;
}

export interface RecoverRouteDisruptionsRequest {
  service_date: string;
  now_min: number;
  drivers: RecoveryDriver[];
  stops?: RecoveryStop[];
  disruptions?: Disruption[];
  intake_bags?: number;
  plans?: Record<string, RoutePlan>;
}

export interface RecoverRouteDisruptionsResponse extends RecoverResult {
  contract: typeof ROUTING_API_VERSION;
  persisted: false;
  customer_metrics: CustomerMetrics;
}

export interface ScoreUnitEconomicsRequest {
  fixture?: "oc-pilot-day";
  service_date?: string;
  stops?: RoutingStop[];
  vehicle?: Vehicle;
  orders?: OrderMoney[];
  wash_cost_per_bag_cents?: number | null;
  persist?: boolean;
}

export interface ScoreUnitEconomicsResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  reason: string;
  persisted: false;
  offers_created: false;
  fixture: boolean;
  source: "fixture" | "hosted" | "supplied";
  rates: Prop22Rates;
  payRates: OnDemandPayRates;
  washCostPerBagCents: number | null;
  scheduledPaySet: boolean;
  routes: RouteEconomics[];
  orders: OrderEconomics[];
  shifts: OptimalShiftPlan;
  totals: UnitEconomicsReport["totals"];
  gap: string | null;
  fixtureReport?: UnitEconomicsReport;
}

export type {
  OnDemandPayRates,
  OptimalShiftPlan,
  OrderEconomics,
  OrderMoney,
  Prop22Rates,
  RouteEconomics,
  UnitEconomicsReport,
};

export interface QuoteDensityWindowRequest {
  fixture?: "oc-density-day";
  benchmark?: boolean;
  service_date?: string;
  now_min?: number;
  zip?: string;
  lat?: number;
  lng?: number;
  kind?: DensityDemandKind;
  bags?: number;
  revenue_cents?: number | null;
  requested_start_min?: number | null;
  requested_end_min?: number | null;
  window_minutes?: number;
  drivers?: DensityDriver[];
  routes?: LiveRoute[];
  demand?: DensityDemand[];
}

export interface QuoteDensityWindowResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  reason: string;
  persisted: false;
  offers_created: false;
  fixture: boolean;
  customer_metrics: CustomerMetrics;
  zip: string | null;
  windowMinutes: number;
  snapshot: ZipDensitySnapshot | null;
  windows: DensityWindowQuote[];
  recommendation: DensityQuote["recommendation"];
  benchmark?: DensityBenchmark;
}

export type {
  DensityBenchmark,
  DensityDemand,
  DensityDemandKind,
  DensityDriver,
  DensityQuote,
  DensityWindowQuote,
  ZipDensitySnapshot,
};

export interface RoutingPreflightRequest {
  /** When true and MAPBOX_SERVER_TOKEN is set, also make one live Matrix call. Simulated probes always run. */
  live?: boolean;
}

export type RoutingPreflightResponse = RoutingPreflightReport;

export interface CompareSolverReplayRequest {
  fixture?: "oc-demand-days" | "oc-pilot-day" | "oc-volume-day" | "oc-coast-day" | "oc-inland-day";
  service_date?: string;
  stops?: RoutingStop[];
  baseline?: "naive" | "optimize" | "dispatch-2" | "dispatch-3";
  candidates?: Array<"naive" | "optimize" | "dispatch-2" | "dispatch-3">;
}

export interface CompareSolverReplayResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  reason: string;
  persisted: false;
  offers_created: false;
  assignments_written: false;
  fixture: boolean;
  passed: boolean;
  baselineConfig: string;
  candidateConfigs: string[];
  days: import("./solverReplay.ts").SolverDayResult[];
  comparisons: import("./solverReplay.ts").SolverComparison[];
  gates: import("./solverReplay.ts").RegressionGate[];
}

export interface WatchDispatchRequest {
  now?: string;
  service_date?: string;
  recover?: boolean;
  already_applied?: string[];
  jobs?: import("./watchdog.ts").WatchdogJobSnapshot[];
  stops?: import("./watchdog.ts").WatchdogStopSnapshot[];
  drivers?: import("./watchdog.ts").WatchdogDriverSnapshot[];
  holds?: import("./watchdog.ts").WatchdogHoldSnapshot[];
  fixture?: "watchdog-day";
}

export interface WatchDispatchResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  autoRecover: boolean;
  autoScan: false;
  persisted: false;
  offers_created: false;
  assignments_written: false;
  stripe_webhook_mutated: false;
  alerts: import("./watchdog.ts").WatchdogAlert[];
  recoveries: import("./watchdog.ts").WatchdogRecoveryPlan[];
  hold_recovery: "skipped" | "settled" | "not_configured" | "failed";
  holds_settled: number;
}

export interface ModelWashhqThroughputRequest {
  fixture?: "oc-pilot-day";
  benchmark?: boolean;
  service_date?: string;
  pickups?: IntakePickup[];
  stops?: RoutingStop[];
  queue_bags?: number;
  queue_bags_by_hub?: Record<string, number>;
  mode?: "scheduled" | "on_demand";
}

export interface ModelWashhqThroughputResponse {
  contract: typeof ROUTING_API_VERSION;
  enabled: boolean;
  multi_hub_enabled: boolean;
  reason?: string;
  persisted: false;
  offers_created: false;
  customer_metrics?: CustomerMetrics;
  fixture?: boolean;
  benchmark?: import("./throughput.ts").ThroughputBenchmark;
  plans?: import("./throughput.ts").ThroughputPlan[];
}

export interface RoutingApiError {
  error: string;
}

export type { CarbonOrderShare, CarbonTelemetry } from "./carbon.ts";
export type { DayScore, DueBackItem };
