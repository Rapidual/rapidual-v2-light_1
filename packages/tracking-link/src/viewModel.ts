import { SUPPORT_EMAIL, SUPPORT_HOURS, SUPPORT_MAIL_URL, SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import type { OrderStage } from "@rapidual/shared";
import { CARE_WINDOW_HOURS } from "./feedback.ts";
import { driverFirstName, redactAddress, redactPersonName, type AddressParts } from "./pii.ts";
import { sustainabilitySummary, type SustainabilityInput, type SustainabilitySummary } from "./sustainability.ts";
import {
  isOrderStage,
  laundryStatusLabel,
  laundryTimeline,
  retailProgressFromRetail,
  retailProgressFromShop,
  retailStatusLabel,
  retailTimeline,
  washHqBadge,
  type TimelineStep,
  type TrackingKind,
} from "./timeline.ts";

export interface EtaWindow {
  start: string | null;
  end: string | null;
  label: string;
}

export interface TrackingSource {
  kind: TrackingKind;
  stage?: string | null;
  shopState?: string | null;
  shopDelivery?: string | null;
  retailStatus?: string | null;
  customerName?: string | null;
  address?: AddressParts;
  addressAuthorized?: boolean;
  bagCount?: number | null;
  bagCustody?: string | null;
  driverName?: string | null;
  etaStart?: string | null;
  etaEnd?: string | null;
  etaLabel?: string | null;
  /** A door photo can show the house number, so it follows the street: only on a link made to show the address. */
  proofPhotoUrl?: string | null;
  deliveredAt?: string | null;
  alreadyRated?: boolean;
  sustainability?: SustainabilityInput;
}

export interface TrackingViewModel {
  kind: TrackingKind;
  statusLabel: string;
  recipientName: string | null;
  addressLabel: string;
  bagCount: number | null;
  washHqBadge: string | null;
  eta: EtaWindow | null;
  driverFirstName: string | null;
  proofOfDeliveryUrl: string | null;
  timeline: TimelineStep[];
  sustainability: SustainabilitySummary;
  delivered: boolean;
  canRate: boolean;
  alreadyRated: boolean;
  support: {
    careWindowHours: number;
    hours: string;
    phone: string;
    email: string;
    telUrl: string;
    mailUrl: string;
    guarantee: string;
  };
}

function etaWindow(source: TrackingSource): EtaWindow | null {
  if (source.etaLabel) {
    return { start: source.etaStart ?? null, end: source.etaEnd ?? null, label: source.etaLabel };
  }
  if (source.etaStart && source.etaEnd) {
    return { start: source.etaStart, end: source.etaEnd, label: "Arrival window" };
  }
  return null;
}

function supportBlock(): TrackingViewModel["support"] {
  return {
    careWindowHours: CARE_WINDOW_HOURS,
    hours: SUPPORT_HOURS,
    phone: SUPPORT_PHONE,
    email: SUPPORT_EMAIL,
    telUrl: SUPPORT_TEL_URL,
    mailUrl: SUPPORT_MAIL_URL,
    guarantee: `${CARE_WINDOW_HOURS}-hour free rewash or refund`,
  };
}

export function buildTrackingViewModel(source: TrackingSource): TrackingViewModel {
  const sustainability = sustainabilitySummary(
    source.sustainability ?? {
      washHqTelemetryPresent: false,
      washHqConfirmed: false,
      telemetryEnabled: false,
      depotPlaceholder: true,
      milesSaved: null,
      co2Kg: null,
    },
  );

  if (source.kind === "laundry") {
    const stage: OrderStage = isOrderStage(source.stage) ? source.stage : "scheduled";
    const delivered = stage === "delivered";
    return {
      kind: "laundry",
      statusLabel: laundryStatusLabel(stage),
      recipientName: redactPersonName(source.customerName),
      addressLabel: redactAddress(source.address ?? {}, source.addressAuthorized === true),
      bagCount: typeof source.bagCount === "number" ? source.bagCount : null,
      washHqBadge: washHqBadge(source.bagCustody, typeof source.bagCount === "number" ? source.bagCount : null),
      eta: delivered ? null : etaWindow(source),
      driverFirstName: driverFirstName(source.driverName),
      proofOfDeliveryUrl: delivered && source.addressAuthorized === true ? (source.proofPhotoUrl ?? null) : null,
      timeline: laundryTimeline(stage),
      sustainability,
      delivered,
      canRate: delivered && source.alreadyRated !== true,
      alreadyRated: source.alreadyRated === true,
      support: supportBlock(),
    };
  }

  const progress =
    source.kind === "shop"
      ? retailProgressFromShop(source.shopState ?? null, source.shopDelivery ?? null)
      : retailProgressFromRetail(source.retailStatus ?? null);
  const delivered = progress === "delivered";
  return {
    kind: source.kind,
    statusLabel: retailStatusLabel(progress),
    recipientName: redactPersonName(source.customerName),
    addressLabel: redactAddress(source.address ?? {}, source.addressAuthorized === true),
    bagCount: null,
    washHqBadge: null,
    eta: delivered ? null : etaWindow(source),
    driverFirstName: driverFirstName(source.driverName),
    proofOfDeliveryUrl: delivered && source.addressAuthorized === true ? (source.proofPhotoUrl ?? null) : null,
    timeline: retailTimeline(progress),
    sustainability,
    delivered,
    canRate: delivered && source.alreadyRated !== true,
    alreadyRated: source.alreadyRated === true,
    support: supportBlock(),
  };
}

export function viewModelLeaksPii(model: TrackingViewModel, secrets: { phone?: string; email?: string; street?: string }): boolean {
  const blob = JSON.stringify(model);
  if (secrets.phone && blob.includes(secrets.phone)) return true;
  if (secrets.email && blob.includes(secrets.email)) return true;
  if (secrets.street && blob.includes(secrets.street)) return true;
  return false;
}
