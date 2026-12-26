import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import type { FlagView, OpsSnapshot } from "@rapidual/ops-console";

const url = import.meta.env.VITE_SUPABASE_URL ?? "";
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

export const configured = Boolean(url && anon && !url.includes("YOUR_PROJECT"));

export const supabase: SupabaseClient | null = configured
  ? createClient(url, anon, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

async function callOps(session: Session, body: Record<string, unknown>): Promise<OpsSnapshot> {
  if (!url) throw new Error("Ops is not configured");
  const res = await fetch(`${url}/functions/v1/founder-ops-console`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
      apikey: anon,
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({})) as { error?: string; snapshot?: OpsSnapshot } & OpsSnapshot;
  if (!res.ok) {
    const err = new Error(payload.error || "The ops console could not load") as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  if (payload.snapshot) return payload.snapshot;
  return payload;
}

export function loadSnapshot(session: Session): Promise<OpsSnapshot> {
  return callOps(session, { action: "snapshot" });
}

export function toggleFlag(session: Session, flag: FlagView, value: boolean | string, confirm: string | null): Promise<OpsSnapshot> {
  return callOps(session, {
    action: "toggle",
    key: flag.key,
    path: flag.path,
    value,
    confirm,
  });
}
