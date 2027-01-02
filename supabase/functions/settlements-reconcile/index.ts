import { corsHeaders, json } from "../_shared/cors.ts";
import { settlementsCallerOk, settlementsFlagOn } from "../_shared/settlementsAuth.ts";
import { persistReconciliation } from "../_shared/settlementsStore.ts";
import {
  buildPayoutStatement,
  necRollupToCsv,
  reconcileStripeBalance,
  rollup1099Nec,
  salesTaxLiabilityByZip,
  statementToCsv,
  statementToJson,
  type InternalSettledTxn,
  type LedgerEntry,
  type PayeeKind,
  type StripeBalanceTxn,
} from "../../../packages/settlements/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

// Daily Stripe balance reconciliation, payout statements, sales-tax liability,
// and 1099-NEC summaries. Off until app_settings.settlements_engine.enabled is true.
// Callers: an admin JWT, the service role, or x-settlements-secret.

serve("settlements-reconcile", async (req) => {
  const limited = await rateLimit(req, "settlements-reconcile");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, message: "POST only" }, 405);
  if (!(await settlementsCallerOk(req))) return json({ ok: false, message: "Forbidden" }, 403);
  if (!(await settlementsFlagOn())) return json({ ok: false, code: "off", message: "Settlements aren't open yet." }, 409);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return json({ ok: false, message: "Bad request" }, 400);
  const action = String(body.action ?? "reconcile");
  const now = typeof body.now === "string" ? body.now : new Date().toISOString();

  if (action === "reconcile") {
    const report = reconcileStripeBalance({
      runId: typeof body.runId === "string" ? body.runId : `recon_${now}`,
      asOf: now,
      internal: Array.isArray(body.internal) ? body.internal as InternalSettledTxn[] : [],
      stripe: Array.isArray(body.stripe) ? body.stripe as StripeBalanceTxn[] : [],
    });
    if (body.persist !== false) await persistReconciliation(report);
    return json({ ok: report.balanced, report });
  }

  if (action === "statement") {
    const payeeKind: PayeeKind = body.payeeKind === "driver" ? "driver" : "retailer";
    const payeeId = typeof body.payeeId === "string" ? body.payeeId : "";
    if (!payeeId) return json({ ok: false, message: "payeeId is required" }, 400);
    const statement = buildPayoutStatement({
      payeeKind,
      payeeId,
      periodStart: typeof body.periodStart === "string" ? body.periodStart : "1970-01-01T00:00:00.000Z",
      periodEnd: typeof body.periodEnd === "string" ? body.periodEnd : now,
      entries: Array.isArray(body.entries) ? body.entries as LedgerEntry[] : [],
    });
    const format = body.format === "csv" ? "csv" : "json";
    return json({
      ok: true,
      format,
      statement,
      download: format === "csv" ? statementToCsv(statement) : statementToJson(statement),
    });
  }

  if (action === "tax") {
    const sales = Array.isArray(body.sales) ? body.sales as Array<{ zip: string; taxableCents: number; taxCents: number; taxBps?: number | null }> : [];
    return json({ ok: true, liability: salesTaxLiabilityByZip(sales) });
  }

  if (action === "nec") {
    const rows = Array.isArray(body.earnings) ? body.earnings as Array<{
      driverId: string; year: number; earningsCents: number; tipsCents: number; prop22Cents: number; paidCents: number;
    }> : [];
    const rollup = rollup1099Nec(rows);
    return json({
      ok: true,
      rollup,
      flagged: rollup.filter((row) => row.meetsThreshold),
      csv: necRollupToCsv(rollup),
    });
  }

  return json({ ok: false, message: "Unknown action" }, 400);
});
