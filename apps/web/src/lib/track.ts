import { ORDER_STAGE_ORDER, type OrderStage } from "@rapidual/shared";
import { stageLabel } from "@rapidual/utils";
import { supabasePublicConfig } from "./company";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TrackLookup =
  | { status: "unconfigured" }
  | { status: "invalid" }
  | { status: "missing" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      order: {
        id: string;
        stage: OrderStage;
        stageLabel: string;
        bagCount: number;
        scheduledFor: string | null;
        updatedAt: string | null;
      };
    };

export function isOrderId(value: string): boolean {
  return UUID.test(value.trim());
}

export async function lookupOrder(orderId: string, fetchImpl: typeof fetch = fetch): Promise<TrackLookup> {
  const id = orderId.trim();
  if (!isOrderId(id)) return { status: "invalid" };
  const config = supabasePublicConfig();
  if (!config) return { status: "unconfigured" };

  try {
    const url = `${config.url}/rest/v1/orders?id=eq.${encodeURIComponent(id)}&select=id,stage,bag_count,scheduled_for,updated_at`;
    const response = await fetchImpl(url, {
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${config.anonKey}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!response.ok) {
      return { status: "error", message: "Tracking is unavailable right now. Try again, or open the Rapidual iPhone app." };
    }
    const rows: unknown = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) return { status: "missing" };
    const row = rows[0];
    if (!row || typeof row !== "object") return { status: "missing" };
    const record = row as Record<string, unknown>;
    const stage = ORDER_STAGE_ORDER.find((item) => item === record.stage);
    if (typeof record.id !== "string" || !stage || typeof record.bag_count !== "number") return { status: "missing" };
    return {
      status: "ready",
      order: {
        id: record.id,
        stage,
        stageLabel: stageLabel(stage),
        bagCount: record.bag_count,
        scheduledFor: typeof record.scheduled_for === "string" ? record.scheduled_for : null,
        updatedAt: typeof record.updated_at === "string" ? record.updated_at : null,
      },
    };
  } catch {
    return { status: "error", message: "Tracking is unavailable right now. Try again, or open the Rapidual iPhone app." };
  }
}

export const TRACK_STEPS: { stage: OrderStage; label: string }[] = ORDER_STAGE_ORDER.map((stage) => ({
  stage,
  label: stageLabel(stage),
}));
