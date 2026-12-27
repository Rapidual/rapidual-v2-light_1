import type { Address, LaundryPreferences } from "@rapidual/shared";
import { checkServiceHours, type HoursCheck, type ServiceMode } from "./hours.ts";
import { BAG_BASE_CENTS, BAG_FLOOR_CENTS, BAG_STEP_CENTS, MAX_BAGS } from "./policy.ts";

export interface CompletedLaundryOrder {
  id: string;
  stage: string;
  paid: boolean;
  bagCount: number;
  addressId: string | null;
  preferences: Partial<LaundryPreferences> | null;
  deliveredAt?: string | null;
}

export interface ReorderDraft {
  sourceOrderId: string;
  bagCount: number;
  perBagCents: number;
  subtotalCents: number;
  address: Address;
  preferences: LaundryPreferences;
  hours: HoursCheck;
  checkoutReady: boolean;
}

export type ReorderResult =
  | { ok: true; draft: ReorderDraft }
  | { ok: false; code: "no_order" | "not_completed" | "no_address" | "bad_bags"; message: string };

/** Per-bag ladder tier in cents. 1 → 700, 5+ → 500. Applies to every bag. */
export function bagTierCents(bags: number): number {
  const n = Math.max(1, Math.floor(bags));
  return Math.max(BAG_FLOOR_CENTS, BAG_BASE_CENTS - BAG_STEP_CENTS * (n - 1));
}

export function bagSubtotalCents(bags: number): number {
  const n = Math.max(0, Math.floor(Number.isFinite(bags) ? bags : 0));
  return n > 0 ? n * bagTierCents(n) : 0;
}

function readPreferences(raw: Partial<LaundryPreferences> | null | undefined): LaundryPreferences {
  const detergent = raw?.detergent;
  const fold = raw?.fold;
  const waterTemp = raw?.waterTemp;
  return {
    detergent: detergent === "hypoallergenic" || detergent === "eco" || detergent === "scent_free" ? detergent : "standard",
    fold: fold === "hang_dry" || fold === "kondo" || fold === "ranger_roll" ? fold : "standard",
    waterTemp: waterTemp === "warm" || waterTemp === "hot" ? waterTemp : "cold",
    starchShirts: raw?.starchShirts === true,
    separateDelicates: raw?.separateDelicates === true,
    ...(typeof raw?.notes === "string" && raw.notes.trim() ? { notes: raw.notes.trim() } : {}),
  };
}

function usableBags(count: number): number | null {
  if (!Number.isInteger(count) || count < 1 || count > MAX_BAGS) return null;
  return count;
}

/**
 * A ready-to-checkout draft from the customer's last completed laundry order.
 * Hours are checked live. Nothing here invents an order, address, or price.
 */
export function buildReorderDraft(input: {
  lastOrder: CompletedLaundryOrder | null;
  address: Address | null;
  now: Date;
  mode?: ServiceMode;
  extraClosedDates?: readonly string[];
}): ReorderResult {
  const order = input.lastOrder;
  if (!order) return { ok: false, code: "no_order", message: "There's no completed laundry order to repeat yet." };
  if (order.stage !== "delivered" || order.paid !== true) {
    return { ok: false, code: "not_completed", message: "Reorder opens after a completed, paid delivery." };
  }
  const bags = usableBags(order.bagCount);
  if (bags == null) return { ok: false, code: "bad_bags", message: "That order's bag count can't be repeated." };
  if (!input.address || (order.addressId && input.address.id !== order.addressId)) {
    return { ok: false, code: "no_address", message: "Save the pickup address from that order first." };
  }

  const hours = checkServiceHours({
    now: input.now,
    zip: input.address.zip,
    mode: input.mode ?? "scheduled",
    extraClosedDates: input.extraClosedDates,
  });

  return {
    ok: true,
    draft: {
      sourceOrderId: order.id,
      bagCount: bags,
      perBagCents: bagTierCents(bags),
      subtotalCents: bagSubtotalCents(bags),
      address: input.address,
      preferences: readPreferences(order.preferences),
      hours,
      checkoutReady: hours.open,
    },
  };
}
