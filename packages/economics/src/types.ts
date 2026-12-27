/** Integer cents. Null means the input is missing, never a guessed zero. */
export type Cents = number;

export type OrderKind = "laundry" | "retail" | "shop";
export type ComingSoon = "coming_soon";
export type Co2Status = "ready" | ComingSoon;
export type ExportAudience = "investor" | "accounting";
export type ExportFormat = "json" | "csv";

export interface CostAssumptions {
  /** Calendar day these rates start applying, YYYY-MM-DD. */
  effectiveOn: string;
  /** Real WashHQ wash cost per counted bag. Null until Thomas sets it. */
  washCostPerBagCents: Cents | null;
  /** Stripe percent fee in basis points. Null until the real rate is set. */
  stripeFeeBps: number | null;
  /** Stripe fixed fee in cents. Null until the real fee is set. */
  stripeFeeFixedCents: Cents | null;
  /** Acquisition spend per new customer. Null until CAC is known. */
  cacCents: Cents | null;
}

export interface LaundryOrderFacts {
  kind: "laundry";
  orderId: string;
  customerId: string | null;
  zip: string | null;
  createdAt: string;
  serviceDate: string | null;
  bagCount: number | null;
  counted: boolean;
  amountCents: Cents | null;
  paid: boolean;
  promoCode: string | null;
  tripFeeCents: Cents | null;
  nightFeeCents: Cents | null;
  amountRefundedCents: Cents;
  driverPayoutCents: Cents | null;
  prop22FloorCents: Cents | null;
  rewashOf: string | null;
  claimPayoutCents: Cents;
  customerName?: string | null;
  phone?: string | null;
  email?: string | null;
  addressLine?: string | null;
}

export interface ShopOrderFacts {
  kind: "shop";
  orderId: string;
  customerId: string | null;
  zip: string | null;
  createdAt: string;
  serviceDate: string | null;
  deliveryCents: Cents | null;
  commissionCents: Cents | null;
  itemsCents: Cents | null;
  taxCents: Cents | null;
  capturedCents: Cents | null;
  paid: boolean;
  amountRefundedCents: Cents;
  driverPayoutCents: Cents | null;
  prop22FloorCents: Cents | null;
  customerName?: string | null;
  phone?: string | null;
  email?: string | null;
  addressLine?: string | null;
}

export interface RetailOrderFacts {
  kind: "retail";
  orderId: string;
  customerId: string | null;
  zip: string | null;
  createdAt: string;
  serviceDate: string | null;
  subtotalCents: Cents | null;
  deliveryCents: Cents | null;
  paid: boolean;
  amountRefundedCents: Cents;
  driverPayoutCents: Cents | null;
  prop22FloorCents: Cents | null;
  customerName?: string | null;
  phone?: string | null;
  email?: string | null;
  addressLine?: string | null;
}

export type OrderFacts = LaundryOrderFacts | ShopOrderFacts | RetailOrderFacts;

export interface ContributionLine {
  orderKey: string;
  kind: OrderKind;
  serviceDate: string | null;
  zip: string | null;
  bags: number | null;
  bagTierCents: Cents | null;
  grossRevenueCents: Cents | null;
  discountCents: Cents | null;
  netRevenueCents: Cents | null;
  stripeFeeCents: Cents | null;
  driverPayoutCents: Cents | null;
  prop22AdjustmentCents: Cents | null;
  washCostCents: Cents | null;
  refundCents: Cents;
  claimPayoutCents: Cents;
  contributionMarginCents: Cents | null;
  missingInputs: string[];
  customerId: string | null;
}

export interface RouteDayFacts {
  driverKey: string;
  serviceDate: string;
  laundryStops: number;
  retailStops: number;
  completedDrops: number;
  shiftSeconds: number | null;
}

export interface SustainabilityFacts {
  washhqConfirmed: boolean;
  washhqLat: number | null;
  washhqLng: number | null;
  telemetryPresent: boolean;
  matrixSource: "mapbox" | "fallback" | null;
  depotPlaceholder: boolean;
  milesSaved: number | null;
  co2Kg: number | null;
}

export interface CombinedRouteReport {
  driverDays: number;
  combinedDriverDays: number;
  soloDriverDays: number;
  combinedRouteShare: number | null;
  dropsPerDriverHour: number | null;
  milesSaved: number | null;
  co2GramsSaved: number | null;
  co2Status: Co2Status;
  missingInputs: string[];
}

export interface CohortWindow {
  days: 30 | 60 | 90;
  eligibleCustomers: number;
  repeatCustomers: number;
  repeatRate: number | null;
}

export interface ZipDensityRow {
  zip: string;
  city: string;
  orders: number;
}

export interface CohortReport {
  asOf: string;
  customers: number;
  orders: number;
  windows: CohortWindow[];
  ltvCents: Cents | null;
  cacCents: Cents | null;
  ltvToCac: number | null;
  zipDensity: ZipDensityRow[];
  missingInputs: string[];
}

export interface DailyRollup {
  serviceDate: string;
  orders: number;
  gmvCents: Cents;
  netRevenueCents: Cents | null;
  totalCostsCents: Cents | null;
  contributionMarginCents: Cents | null;
  combinedRouteShare: number | null;
  activeZips: number;
  co2GramsSaved: number | null;
  co2Status: Co2Status;
  missingInputs: string[];
}

export interface InvestorSnapshot {
  generatedFor: string;
  from: string;
  to: string;
  audience: ExportAudience;
  assumptions: CostAssumptions;
  orders: Array<Record<string, string | number | boolean | null>>;
  daily: DailyRollup[];
  cohorts: CohortReport;
  routes: CombinedRouteReport;
  missingInputs: string[];
}

export const EMPTY_ASSUMPTIONS: CostAssumptions = {
  effectiveOn: "2026-12-10",
  washCostPerBagCents: null,
  stripeFeeBps: null,
  stripeFeeFixedCents: null,
  cacCents: null,
};

export const PILOT_START = "2026-12-10";
export const METERS_PER_MILE = 1609.344;
export const CO2_G_PER_VEHICLE_MILE = 400;
export const CLAIM_CAP_CENTS = 10_000;
