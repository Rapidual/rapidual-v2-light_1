import { corsHeaders, json } from "../_shared/cors.ts";
import { readCatalog } from "@rapidual/shared";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string; hint?: string } | null }>;

export interface Deps {
  rpc: Rpc;
  caller: () => Promise<{ id: string } | null>;
}

const ACTIONS = new Set([
  "status", "onboard", "set_hours", "apply_holidays", "open_at",
  "ingest_csv", "ingest_barcodes", "oos_plan", "oos_apply",
  "statement", "close_statement", "closed_statements",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asUuid(value: unknown): string | null {
  const text = asString(value);
  return text && UUID.test(text) ? text : null;
}

function fail(error: { message: string; code?: string; hint?: string }) {
  const status = error.code === "42501" ? 403 : error.hint === "off" ? 409 : 400;
  return json({ ok: false, code: error.hint ?? error.code ?? "error", message: error.message }, status);
}

export async function handleRetailerOps(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, code: "method", message: "POST only." }, 405);

  const caller = await deps.caller();
  if (!caller) return json({ ok: false, code: "auth", message: "Sign in first." }, 401);

  let body: Record<string, unknown>;
  try {
    body = asRecord(await req.json()) ?? {};
  } catch {
    return json({ ok: false, code: "body", message: "Send JSON." }, 400);
  }
  const action = asString(body.action);
  if (!action || !ACTIONS.has(action)) return json({ ok: false, code: "action", message: "Unknown action." }, 400);

  if (action === "status") {
    const { data, error } = await deps.rpc("retailer_ops", {});
    if (error) return fail(error);
    return json({ ok: true, enabled: data === true });
  }

  const enabled = await deps.rpc("retailer_ops", {});
  if (enabled.error) return fail(enabled.error);
  if (enabled.data !== true) return json({ ok: false, code: "off", message: "Retailer ops isn't on." }, 409);

  if (action === "onboard") {
    const hours = body.hours;
    if (!Array.isArray(hours)) return json({ ok: false, code: "hours", message: "Add opening hours." }, 400);
    const { data, error } = await deps.rpc("retailer_onboard", {
      p_owner: asUuid(body.owner) ?? caller.id,
      p_partner_name: asString(body.partner_name),
      p_contact: asString(body.contact),
      p_phone: asString(body.phone),
      p_store_name: asString(body.store_name),
      p_category: asString(body.category),
      p_line1: asString(body.line1),
      p_city: asString(body.city),
      p_zip: asString(body.zip),
      p_lat: typeof body.lat === "number" ? body.lat : null,
      p_lng: typeof body.lng === "number" ? body.lng : null,
      p_hours: hours,
      p_about: asString(body.about),
      p_store_phone: asString(body.store_phone),
    });
    if (error) return fail(error);
    return json({ ok: true, result: data });
  }

  const store = asUuid(body.store_id);
  if (!store && action !== "onboard") return json({ ok: false, code: "store", message: "Name the store." }, 400);

  if (action === "set_hours") {
    if (!Array.isArray(body.hours)) return json({ ok: false, code: "hours", message: "Add opening hours." }, 400);
    const { data, error } = await deps.rpc("retailer_set_hours", { p_store: store, p_hours: body.hours });
    if (error) return fail(error);
    return json({ ok: true, result: data });
  }
  if (action === "apply_holidays") {
    const { data, error } = await deps.rpc("retailer_apply_holidays", { p_store: store });
    if (error) return fail(error);
    return json({ ok: true, added: data });
  }
  if (action === "open_at") {
    const at = asString(body.at);
    const { data, error } = await deps.rpc("retailer_store_open_at", at ? { p_store: store, p_at: at } : { p_store: store });
    if (error) return fail(error);
    return json({ ok: true, open: data === true });
  }
  if (action === "ingest_csv") {
    const csv = typeof body.csv === "string" ? body.csv : "";
    const parsed = readCatalog(csv);
    if (parsed.problems.length) return json({ ok: false, code: "csv", problems: parsed.problems }, 400);
    const { data, error } = await deps.rpc("retailer_ingest_catalog", { p_store: store, p_rows: parsed.rows });
    if (error) return fail(error);
    return json({ ok: true, result: data });
  }
  if (action === "ingest_barcodes") {
    if (!Array.isArray(body.rows)) return json({ ok: false, code: "barcode", message: "Send barcode rows." }, 400);
    const { data, error } = await deps.rpc("retailer_ingest_barcodes", { p_store: store, p_rows: body.rows });
    if (error) return fail(error);
    return json({ ok: true, result: data });
  }
  if (action === "oos_plan" || action === "oos_apply") {
    const order = asUuid(body.order_id);
    if (!order) return json({ ok: false, code: "order", message: "Name the order." }, 400);
    const { data, error } = await deps.rpc(action === "oos_plan" ? "retailer_oos_plan" : "retailer_oos_apply", { p_order: order, p_store: store });
    if (error) return fail(error);
    return json({ ok: true, result: data });
  }
  if (action === "closed_statements") {
    const { data, error } = await deps.rpc("retailer_closed_statements", { p_store: store });
    if (error) return fail(error);
    return json({ ok: true, result: data });
  }
  const from = asString(body.period_start);
  const to = asString(body.period_end);
  if (!from || !to || !DATE.test(from) || !DATE.test(to)) return json({ ok: false, code: "period", message: "Pick a start and end date." }, 400);
  const { data, error } = await deps.rpc(action === "close_statement" ? "retailer_close_statement" : "retailer_statement", {
    p_store: store, p_from: from, p_to: to,
  });
  if (error) return fail(error);
  return json({ ok: true, result: data });
}
