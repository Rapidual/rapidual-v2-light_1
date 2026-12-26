import { isInServiceArea } from "@rapidual/shared";
import { isPickupWindowId, weekdayAllowed } from "./calendar.ts";
import {
  B2B_ORG_TYPES,
  err,
  ok,
  type B2BAccount,
  type B2BLocation,
  type B2BOrgType,
  type B2BPricingKind,
  type Cadence,
  type EngineOutcome,
  type InvoiceTerms,
  type PickupWindowId,
} from "./types.ts";

export function isOrgType(value: unknown): value is B2BOrgType {
  return typeof value === "string" && (B2B_ORG_TYPES as readonly string[]).includes(value);
}

export function createB2BAccount(input: {
  id: string;
  ownerUserId: string;
  orgName: string;
  orgType: B2BOrgType;
  pricingKind: B2BPricingKind;
  perBagCents?: number | null;
  flatMonthlyCents?: number | null;
  terms: InvoiceTerms;
  stripeCustomerId?: string | null;
}): EngineOutcome<B2BAccount> {
  const name = input.orgName.trim();
  if (name.length < 2) return err("invalid_name", "Enter the organization name.");
  if (!isOrgType(input.orgType)) return err("invalid_org", "Choose an organization type.");
  if (input.terms !== "net15" && input.terms !== "net30") return err("invalid_terms", "Invoice terms are net-15 or net-30.");
  if (input.pricingKind === "per_bag") {
    const cents = Math.floor(input.perBagCents ?? 0);
    if (cents < 1) return err("invalid_rate", "A per-bag account needs a negotiated rate.");
    return ok({
      id: input.id,
      ownerUserId: input.ownerUserId,
      orgName: name,
      orgType: input.orgType,
      pricingKind: "per_bag",
      perBagCents: cents,
      flatMonthlyCents: null,
      terms: input.terms,
      stripeCustomerId: input.stripeCustomerId ?? null,
      status: "active",
    });
  }
  if (input.pricingKind !== "flat_monthly") return err("invalid_pricing", "Choose per-bag or flat monthly pricing.");
  const flat = Math.floor(input.flatMonthlyCents ?? 0);
  if (flat < 1) return err("invalid_rate", "A flat monthly account needs a monthly amount.");
  return ok({
    id: input.id,
    ownerUserId: input.ownerUserId,
    orgName: name,
    orgType: input.orgType,
    pricingKind: "flat_monthly",
    perBagCents: null,
    flatMonthlyCents: flat,
    terms: input.terms,
    stripeCustomerId: input.stripeCustomerId ?? null,
    status: "active",
  });
}

export function addB2BLocation(input: {
  id: string;
  account: B2BAccount;
  label: string;
  line1: string;
  city: string;
  zip: string;
  pickupWeekday: number;
  windowId: PickupWindowId;
  bagsPerPickup: number;
  cadence: Cadence;
  anchorDate: string;
}): EngineOutcome<B2BLocation> {
  if (input.account.status !== "active") return err("inactive", "This commercial account is not active.");
  if (!isInServiceArea(input.zip)) return err("out_of_area", "That ZIP is outside the Orange County service area.");
  if (!weekdayAllowed(input.pickupWeekday)) return err("invalid_weekday", "Scheduled pickups run Monday to Friday.");
  if (!isPickupWindowId(input.windowId)) return err("invalid_window", "Choose a pickup window between 8 AM and 6 PM.");
  const bags = Math.floor(input.bagsPerPickup);
  if (bags < 1) return err("invalid_bags", "Each location needs at least one bag.");
  if (input.cadence !== "weekly" && input.cadence !== "biweekly") return err("invalid_cadence", "Choose weekly or bi-weekly.");
  return ok({
    id: input.id,
    accountId: input.account.id,
    label: input.label.trim() || "Location",
    line1: input.line1.trim(),
    city: input.city.trim(),
    zip: input.zip,
    pickupWeekday: input.pickupWeekday,
    windowId: input.windowId,
    bagsPerPickup: bags,
    cadence: input.cadence,
    anchorDate: input.anchorDate,
    active: true,
  });
}

export function daysUntilDue(terms: InvoiceTerms): number {
  return terms === "net30" ? 30 : 15;
}
