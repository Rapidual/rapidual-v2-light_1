/**
 * Routing API contract v1. docs/routing-api.md is the prose promise.
 * Additive fields are allowed. Removing or renaming a field is a new version.
 */
import type {
  DayScore,
  InsertionCandidate,
  LiveRoute,
  RankedOffer,
  ReplayReport,
  RoutePlan,
  RoutingStop,
  Vehicle,
} from "./types.ts";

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
  routes: LiveRoute[];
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
  fixture?: "oc-pilot-day";
  service_date?: string;
  stops?: RoutingStop[];
  vehicle?: Vehicle;
}

export interface ReplayRouteDayResponse extends ReplayReport {
  contract: typeof ROUTING_API_VERSION;
}

export interface RoutingApiError {
  error: string;
}

export type { DayScore };
