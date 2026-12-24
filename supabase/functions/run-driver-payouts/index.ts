import { runPayouts, type DuePayout } from "../../../packages/utils/src/driverPayouts.ts";
import { recordOpenBackendError } from "../_shared/backendErrors.ts";
import { adminClient, stripe, stripeConfigured } from "../_shared/clients.ts";
import { json } from "../_shared/cors.ts";
import { liveKey, lookUpAccount, saveAccount } from "../_shared/payouts.ts";
import { signedByJob } from "../_shared/signedJob.ts";

// Called by driver_payouts_tick() in the database, once a day, when a driver is due
// pay. The caller signs the body. Nobody else gets in. The database decides who is
// due what, and it refuses unless its switch agrees with this Stripe key.
Deno.serve(async (req) => {
  const body = await req.text();
  if (!(await signedByJob(body, req.headers.get("x-job-signature"), Deno.env.get("DRIVER_PAYOUTS_SECRET") ?? null, new Date()))) {
    return json({ ok: false, message: "Forbidden" }, 403);
  }
  if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);
  const rows = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T[]> => {
    const { data, error } = await adminClient.rpc(name, args);
    if (error) throw new Error(error.message);
    return (data ?? []) as T[];
  };
  try {
    const run = await runPayouts({
      accounts: () => rows<{ driver_id: string; account: string }>("payout_accounts_due"),
      look: (account) => lookUpAccount(account).catch(() => null),
      saveAccount: async (driver, account, state) => { await saveAccount(driver, account, state); },
      claim: () => rows<DuePayout>("claim_driver_payouts", { p_live: liveKey() }),
      find: async (payout) => {
        try {
          const made = await stripe.transfers.list({ transfer_group: payout.payout_id, limit: 1 });
          const [first] = made.data;
          return first ? { ok: true, id: first.id } : null;
        } catch {
          return { ok: false, refused: false };
        }
      },
      transfer: async (payout, idempotencyKey) => {
        try {
          const made = await stripe.transfers.create({
            amount: payout.cents,
            currency: "usd",
            destination: payout.account,
            transfer_group: payout.payout_id,
            description: "Rapidual driver pay",
            metadata: { rapidual_driver_payout: payout.payout_id },
          }, { idempotencyKey });
          return { ok: true, id: made.id };
        } catch (error) {
          const failed = error as { type?: string; message?: string };
          const refused = failed.type === "StripeInvalidRequestError" || failed.type === "StripePermissionError";
          console.error("driver payout", payout.payout_id, failed.type ?? "unknown");
          return refused ? { ok: false, refused: true, message: failed.message ?? "Stripe refused it" } : { ok: false, refused: false };
        }
      },
      finish: async (payout, transferId, failure) => {
        const { error } = await adminClient.rpc("finish_driver_payout", {
          p_payout: payout.payout_id, p_attempt: payout.attempt, p_transfer: transferId, p_failure: failure,
        });
        // The next run finds the transfer in Stripe and records it then.
        if (error) console.error("driver payout was not recorded", payout.payout_id, error.message);
      },
    });
    if (run.unknown > 0) await recordOpenBackendError("driver-payout", "Stripe did not answer for some driver payouts. They are checked again tomorrow.", { count: String(run.unknown) });
    return json({ ok: run.failed + run.unknown === 0, ...run }, run.failed + run.unknown === 0 ? 200 : 500);
  } catch (error) {
    await recordOpenBackendError("driver-payout", error instanceof Error ? error.message : "payout run failed", {});
    return json({ ok: false }, 500);
  }
});
