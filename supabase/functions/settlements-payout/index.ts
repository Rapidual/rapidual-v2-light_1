import { corsHeaders, json } from "../_shared/cors.ts";
import { settlementsCallerOk, settlementsFlagOn } from "../_shared/settlementsAuth.ts";
import { persistBatch, persistLedger } from "../_shared/settlementsStore.ts";
import {
  assemblePayoutBatch,
  executeBatchTransfers,
  settleDriverTrip,
  settleRetailOrder,
  stripeFromEnv,
  toConnectAccount,
  weekStartMonday,
  type ConnectAccount,
  type DriverTripInput,
  type PayeeKind,
  type RetailOrderInput,
} from "../../../packages/settlements/src/index.ts";
import { PayoutLedger } from "../../../packages/settlements/src/ledger.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

// Builds and, unless dry-run, executes retailer and driver payout batches.
// Off until app_settings.settlements_engine.enabled is true.
// Callers: an admin JWT, the service role, or x-settlements-secret.

serve("settlements-payout", async (req) => {
  const limited = await rateLimit(req, "settlements-payout");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, message: "POST only" }, 405);
  if (!(await settlementsCallerOk(req))) return json({ ok: false, message: "Forbidden" }, 403);
  if (!(await settlementsFlagOn())) return json({ ok: false, code: "off", message: "Settlements aren't open yet." }, 409);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return json({ ok: false, message: "Bad request" }, 400);

  const dryRun = body.dryRun !== false;
  const schedule = body.schedule === "instant" ? "instant" : "weekly";
  const now = typeof body.now === "string" ? body.now : new Date().toISOString();
  const stripe = stripeFromEnv(Deno.env, dryRun);

  if (body.action === "onboard") {
    const payeeKind = body.payeeKind === "retailer" ? "retailer" : "driver";
    const payeeId = typeof body.payeeId === "string" ? body.payeeId : "";
    if (!payeeId) return json({ ok: false, message: "payeeId is required" }, 400);
    const account = await stripe.createExpressAccount({
      payeeKind,
      payeeId,
      email: typeof body.email === "string" ? body.email : undefined,
    });
    const here = `${Deno.env.get("SUPABASE_URL")}/functions/v1/settlements-payout`;
    const link = await stripe.createOnboardingLink({ accountId: account.id, refreshUrl: here, returnUrl: here });
    return json({ ok: true, dryRun, accountId: account.id, url: link.url, readiness: toConnectAccount(payeeKind, payeeId, account) });
  }

  const retailOrders = Array.isArray(body.retailOrders) ? body.retailOrders as RetailOrderInput[] : [];
  const driverTrips = Array.isArray(body.driverTrips) ? body.driverTrips as DriverTripInput[] : [];
  const accounts = Array.isArray(body.accounts) ? body.accounts as ConnectAccount[] : [];

  const ledger = new PayoutLedger();
  const retailSplits = retailOrders.map((order) => settleRetailOrder(order));
  const driverSplits = driverTrips.map((trip) => settleDriverTrip({ ...trip, instant: schedule === "instant" }));
  for (const [i, split] of retailSplits.entries()) {
    const order = retailOrders[i]!;
    ledger.settleRetail(split, { deliveredAt: order.deliveredAt, disputed: order.disputed, now });
  }
  for (const [i, split] of driverSplits.entries()) {
    const trip = driverTrips[i]!;
    ledger.settleDriver(split, { completedAt: trip.completedAt, disputed: trip.disputed, now });
  }
  ledger.releaseHoldbacks(now);

  const payees = [
    ...retailSplits.map((split) => ({ payeeKind: "retailer" as PayeeKind, payeeId: split.retailerId })),
    ...driverSplits.map((split) => ({ payeeKind: "driver" as PayeeKind, payeeId: split.driverId })),
  ].filter((row, index, all) => all.findIndex((other) => other.payeeKind === row.payeeKind && other.payeeId === row.payeeId) === index);

  const periodStart = typeof body.periodStart === "string" ? body.periodStart : weekStartMonday(now);
  const batch = assemblePayoutBatch({
    ledger,
    accounts,
    schedule,
    now,
    periodStart,
    periodEnd: typeof body.periodEnd === "string" ? body.periodEnd : now,
    payees: schedule === "instant" ? payees.slice(0, 1) : payees,
    instantRequestId: typeof body.requestId === "string" ? body.requestId : undefined,
  });

  const transfers = dryRun
    ? batch.items.map((item) => ({ payeeId: item.payeeId, ok: true, id: null, dryRun: true, refused: false, message: null }))
    : await executeBatchTransfers(stripe, batch.items, batch.idempotencyKey);

  if (body.persist !== false) {
    await persistLedger(ledger.entries);
    await persistBatch(batch, dryRun);
  }

  return json({
    ok: transfers.every((row) => row.ok),
    dryRun,
    schedule,
    retailSplits,
    driverSplits,
    batch: { ...batch, status: dryRun ? "dry_run" : "submitted" },
    transfers,
  });
});
