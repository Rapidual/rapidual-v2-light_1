import type { Address, LaundryPreferences } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";
import { ownerId } from "@/lib/live";
import {
  buildReorderDraft,
  type CompletedLaundryOrder,
  type ReorderResult,
  type ServiceMode,
} from "../../../../../packages/growth/src/index.ts";

export interface LastLaundry {
  order: CompletedLaundryOrder;
  address: Address | null;
}

function asPreferences(raw: unknown): Partial<LaundryPreferences> | null {
  if (typeof raw !== "object" || raw === null) return null;
  return raw as Partial<LaundryPreferences>;
}

function asAddress(row: Record<string, unknown> | null): Address | null {
  if (!row || typeof row.id !== "string" || typeof row.line1 !== "string" || typeof row.zip !== "string") return null;
  if (typeof row.lat !== "number" || typeof row.lng !== "number") return null;
  return {
    id: row.id,
    label: typeof row.label === "string" ? row.label : "Home",
    line1: row.line1,
    line2: typeof row.line2 === "string" ? row.line2 : undefined,
    city: typeof row.city === "string" ? row.city : "",
    state: typeof row.state === "string" ? row.state : "CA",
    zip: row.zip,
    lat: row.lat,
    lng: row.lng,
    verifiedSource: row.verified_source === "mapbox_search" ? "mapbox_search" : undefined,
  };
}

/** The customer's last completed, paid laundry order and its saved address. Null when there isn't one. */
export async function fetchLastCompletedLaundry(): Promise<LastLaundry | null> {
  const uid = await ownerId();
  if (!uid) return null;
  const { data, error } = await supabase
    .from("orders")
    .select("id, stage, paid, bag_count, address_id, preferences, updated_at, addresses(id, label, line1, line2, city, state, zip, lat, lng, verified_source)")
    .eq("user_id", uid)
    .eq("stage", "delivered")
    .eq("paid", true)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const addressRow = data.addresses && !Array.isArray(data.addresses) ? data.addresses as Record<string, unknown> : null;
  return {
    order: {
      id: data.id as string,
      stage: data.stage as string,
      paid: data.paid === true,
      bagCount: data.bag_count as number,
      addressId: (data.address_id as string | null) ?? null,
      preferences: asPreferences(data.preferences),
      deliveredAt: typeof data.updated_at === "string" ? data.updated_at : null,
    },
    address: asAddress(addressRow),
  };
}

export async function loadReorderDraft(mode: ServiceMode = "scheduled"): Promise<ReorderResult | null> {
  const last = await fetchLastCompletedLaundry();
  if (!last) return { ok: false, code: "no_order", message: "There's no completed laundry order to repeat yet." };
  return buildReorderDraft({ lastOrder: last.order, address: last.address, now: new Date(), mode });
}

export interface ReferralState {
  code: string;
  url: string;
  giveCents: number;
  getCents: number;
  balanceCents: number;
  redeemed: boolean;
  unlocked: boolean;
}

export async function fetchReferralState(): Promise<ReferralState | null> {
  const { data, error } = await supabase.functions.invoke("growth-referrals", { body: { action: "code" } });
  if (error || !data || data.ok !== true) return null;
  if (typeof data.code !== "string" || typeof data.url !== "string") return null;
  return {
    code: data.code,
    url: data.url,
    giveCents: typeof data.giveCents === "number" ? data.giveCents : 0,
    getCents: typeof data.getCents === "number" ? data.getCents : 0,
    balanceCents: typeof data.balanceCents === "number" ? data.balanceCents : 0,
    redeemed: data.redeemed === true,
    unlocked: data.unlocked === true,
  };
}

export async function submitPostDeliveryReview(input: {
  orderId: string;
  stars: number;
  tipCents: number;
  issueReport?: string;
}): Promise<{ ok: true; promptAppStore: boolean; supportEmail: string | null; supportPhone: string | null } | { ok: false; message: string }> {
  const { data, error } = await supabase.functions.invoke("growth-referrals", {
    body: { action: "review", ...input },
  });
  if (error || !data || data.ok !== true) {
    return { ok: false, message: typeof data?.message === "string" ? data.message : "That didn't go through. Try again." };
  }
  return {
    ok: true,
    promptAppStore: data.promptAppStore === true,
    supportEmail: typeof data.supportEmail === "string" ? data.supportEmail : null,
    supportPhone: typeof data.supportPhone === "string" ? data.supportPhone : null,
  };
}
