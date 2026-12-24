import { orderIsActive } from "@rapidual/utils";
import type { ActiveDeletion } from "@rapidual/ui";
import { supabase } from "./supabase";

/** Live orders only. Returns null when nothing is active. */
export async function loadActiveDeletion(): Promise<ActiveDeletion | null> {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) return null;

  const [{ data: orders }, { data: retail }] = await Promise.all([
    supabase.from("orders").select("id, stage, bag_count, scheduled_for").eq("user_id", userId),
    supabase.from("retail_orders").select("id, status, created_at").eq("user_id", userId),
  ]);

  const laundry = (orders ?? []).filter((row) => orderIsActive(String(row.stage)));
  const stores = (retail ?? []).filter((row) => orderIsActive(String(row.status)));
  if (laundry.length === 0 && stores.length === 0) return null;

  if (laundry.length > 0) {
    const bags = laundry.reduce((sum, row) => sum + Number(row.bag_count ?? 0), 0);
    const latest = laundry.reduce((best, row) => (String(row.scheduled_for) > best ? String(row.scheduled_for) : best), String(laundry[0]?.scheduled_for ?? ""));
    return {
      bags: Math.max(bags, 1),
      returnOn: formatReturn(latest),
      orderId: String(laundry[0]?.id ?? ""),
      label: "Laundry order",
    };
  }

  const first = stores[0];
  return {
    bags: stores.length,
    returnOn: formatReturn(String(first?.created_at ?? new Date().toISOString())),
    orderId: String(first?.id ?? ""),
    label: "Store order",
  };
}

function formatReturn(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "soon";
  return date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

export async function deleteAccount(): Promise<{ ok: boolean; code?: string; nothingDeleted?: boolean }> {
  try {
    const { data, error } = await supabase.functions.invoke("delete-account", { body: { confirm: "DELETE" } });
    if (error) {
      const parsed = await readFunctionBody(error);
      if (!parsed.code) throw new Error("No response");
      return { ok: false, code: parsed.code, nothingDeleted: parsed.nothingDeleted !== false };
    }
    const body = data as { ok?: boolean; code?: string; nothingDeleted?: boolean } | null;
    if (!body) throw new Error("No response");
    if (body.ok !== true) {
      return { ok: false, code: body.code, nothingDeleted: body.nothingDeleted !== false };
    }
    return { ok: true };
  } catch (e) {
    throw e instanceof Error ? e : new Error("No response");
  }
}

async function readFunctionBody(error: { context?: unknown }): Promise<{ code?: string; nothingDeleted?: boolean }> {
  const context = error.context;
  if (typeof context === "object" && context !== null && "json" in context && typeof (context as { json?: unknown }).json === "function") {
    try {
      const body = await (context as { json: () => Promise<{ code?: unknown; nothingDeleted?: unknown }> }).json();
      return {
        code: typeof body.code === "string" ? body.code : undefined,
        nothingDeleted: body.nothingDeleted === false ? false : undefined,
      };
    } catch {
      return {};
    }
  }
  return {};
}
