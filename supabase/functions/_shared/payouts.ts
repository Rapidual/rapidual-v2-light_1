import { caught } from "./crash.ts";
import { accountState, runPayouts, type AccountState, type DuePayout } from "../../../packages/utils/src/driverPayouts.ts";
import { recordOpenBackendError } from "./backendErrors.ts";
import { adminClient, stripe, stripeConfigured, userClient } from "./clients.ts";
import { corsHeaders, json } from "./cors.ts";
import { rateLimit } from "./rateLimit.ts";
import { signedByJob } from "./signedJob.ts";

// Drivers and stores are paid the same way: Stripe Connect Express. What differs is
// who they are and which functions in the database keep their record.

interface Payee {
  kind: "driver" | "partner";
  /** The function's own address, which Stripe sends them back to. */
  path: string;
  secret: string;
  source: "driver-payout" | "partner-payout";
  memo: string;
  rpc: { account: string; accountArg: string; save: string; ownerArg: string; due: string; claim: string; finish: string };
  notYou: string;
  /** Who gets paid when this person taps, or null when it isn't open to them. */
  owner: (userId: string, found: { owner?: string | null } | null) => Promise<string | null>;
  /** Null lets Stripe ask. A driver is a person. A store may be a company. */
  businessType: "individual" | null;
}

export const DRIVERS: Payee = {
  kind: "driver", path: "driver-payouts", secret: "DRIVER_PAYOUTS_SECRET", source: "driver-payout", memo: "Rapidual driver pay", businessType: "individual",
  rpc: { account: "payout_account", accountArg: "p_driver", save: "save_payout_account", ownerArg: "p_driver", due: "payout_accounts_due", claim: "claim_driver_payouts", finish: "finish_driver_payout" },
  notYou: "Only drivers can set up pay",
  owner: async (userId) => {
    const { data } = await adminClient.from("profiles").select("is_driver").eq("id", userId).maybeSingle();
    return data?.is_driver === true ? userId : null;
  },
};
export const PARTNERS: Payee = {
  kind: "partner", path: "partner-payouts", secret: "PARTNER_PAYOUTS_SECRET", source: "partner-payout", memo: "Rapidual store sales", businessType: null,
  rpc: { account: "partner_payout_account", accountArg: "p_user", save: "save_partner_payout_account", ownerArg: "p_owner", due: "partner_accounts_due", claim: "claim_partner_payouts", finish: "finish_partner_payout" },
  notYou: "Only stores can set up pay",
  owner: async (_userId, found) => found?.owner ?? null,
};

/** Whether the key in this function moves real money. Test and restricted test keys don't. */
const liveKey = (): boolean => /^(sk|rk)_live_/.test(Deno.env.get("STRIPE_SECRET_KEY") ?? "");
const lookUpAccount = async (account: string): Promise<AccountState> => accountState(await stripe.accounts.retrieve(account));

/** The account we keep. It's the first one saved, if two were made at once. */
async function saveAccount(payee: Payee, owner: string, account: string, state: AccountState): Promise<string> {
  const { data, error } = await adminClient.rpc(payee.rpc.save, {
    [payee.rpc.ownerArg]: owner, p_live: liveKey(), p_account: account, p_ready: state.ready, p_needs_info: state.needsInfo,
  });
  if (error || typeof data !== "string") throw new Error(error?.message ?? "account was not saved");
  return data;
}

/**
 * Someone sets up where they're paid, on Stripe's own pages. Rapidual never sees a
 * bank account, a card, or a Social Security number.
 *   { action: "open" }     a link: setup until Stripe has what it needs, then their Stripe page
 *   { action: "refresh" }  asks Stripe how the account is doing
 */
export async function setUpPay(req: Request, payee: Payee): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const limited = await rateLimit(req, payee.path);
  if (limited) return limited;
  // Stripe's setup page sends them here at the end. It's plain text, because that's all it needs to be.
  if (req.method === "GET") return new Response("All set. Close this page to go back to Rapidual.", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  try {
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Sign in again" }, 401);
    const { data, error } = await adminClient.rpc(payee.rpc.account, { [payee.rpc.accountArg]: user.id });
    if (error) throw new Error(error.message);
    const found = data as { mode: "off" | "test" | "live"; account: string | null; owner?: string | null } | null;
    const owner = await payee.owner(user.id, found);
    if (!owner || !found) return json({ ok: false, message: payee.notYou }, 403);

    if (found.mode === "off") return json({ ok: false, code: "off", message: "Payouts aren't open yet" }, 409);
    // A test switch with a live key, or the other way around, would mix real and pretend money.
    if (!stripeConfigured() || (found.mode === "live") !== liveKey()) return json({ ok: false, code: "not_configured", message: "Payouts aren't set up yet" }, 503);

    const body = await req.json().catch(() => null) as { action?: unknown } | null;
    if (body?.action === "refresh") {
      if (!found.account) return json({ ok: true, ready: false });
      const state = await lookUpAccount(found.account);
      await saveAccount(payee, owner, found.account, state);
      return json({ ok: true, ready: state.ready });
    }
    if (body?.action !== "open") return json({ ok: false, message: "Unknown action" }, 400);

    let account = found.account;
    if (!account) {
      const made = await stripe.accounts.create({
        type: "express",
        country: "US",
        email: user.email,
        ...(payee.businessType ? { business_type: payee.businessType } : {}),
        capabilities: { transfers: { requested: true } },
        metadata: { [`rapidual_${payee.kind}`]: owner },
      }, { idempotencyKey: `${payee.kind}-account:${owner}` });
      account = await saveAccount(payee, owner, made.id, { ready: false, needsInfo: true });
    }
    const state = await lookUpAccount(account);
    await saveAccount(payee, owner, account, state);
    if (!state.needsInfo) {
      const page = await stripe.accounts.createLoginLink(account);
      return json({ ok: true, url: page.url });
    }
    const here = `${Deno.env.get("SUPABASE_URL")}/functions/v1/${payee.path}`;
    const link = await stripe.accountLinks.create({ account, type: "account_onboarding", refresh_url: here, return_url: here });
    return json({ ok: true, url: link.url });
  } catch (error) {
    caught(req, error);
    console.error(payee.path, error instanceof Error ? error.message : error);
    return json({ ok: false, message: "Stripe didn't open. Try again in a minute." }, 502);
  }
}

/**
 * Called by the database once a day, when someone is due money. The caller signs the
 * body. Nobody else gets in. The database decides who is due what, and it refuses
 * unless its switch agrees with this Stripe key.
 */
export async function payEveryone(req: Request, payee: Payee): Promise<Response> {
  const limited = await rateLimit(req, payee.path);
  if (limited) return limited;
  const body = await req.text();
  if (!(await signedByJob(body, req.headers.get("x-job-signature"), Deno.env.get(payee.secret) ?? null, new Date()))) {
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
      accounts: async () => (await rows<{ owner?: string; driver_id?: string; account: string }>(payee.rpc.due)).map((r) => ({ owner: r.owner ?? r.driver_id ?? "", account: r.account })),
      look: (account) => lookUpAccount(account).catch(() => null),
      saveAccount: async (owner, account, state) => { await saveAccount(payee, owner, account, state); },
      claim: () => rows<DuePayout>(payee.rpc.claim, { p_live: liveKey() }),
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
            description: payee.memo,
            metadata: { [`rapidual_${payee.kind}_payout`]: payout.payout_id },
          }, { idempotencyKey });
          return { ok: true, id: made.id };
        } catch (error) {
          const failed = error as { type?: string; message?: string };
          const refused = failed.type === "StripeInvalidRequestError" || failed.type === "StripePermissionError";
          console.error(payee.source, payout.payout_id, failed.type ?? "unknown");
          return refused ? { ok: false, refused: true, message: failed.message ?? "Stripe refused it" } : { ok: false, refused: false };
        }
      },
      finish: async (payout, transferId, failure) => {
        const { error } = await adminClient.rpc(payee.rpc.finish, {
          p_payout: payout.payout_id, p_attempt: payout.attempt, p_transfer: transferId, p_failure: failure,
        });
        // The next run finds the transfer in Stripe and records it then.
        if (error) console.error(payee.source, "was not recorded", payout.payout_id, error.message);
      },
    }, payee.kind);
    if (run.unknown > 0) await recordOpenBackendError(payee.source, `Stripe did not answer for some ${payee.kind} payouts. They are checked again tomorrow.`, { count: String(run.unknown) });
    return json({ ok: run.failed + run.unknown === 0, ...run }, run.failed + run.unknown === 0 ? 200 : 500);
  } catch (error) {
    caught(req, error);
    await recordOpenBackendError(payee.source, error instanceof Error ? error.message : "payout run failed", {});
    return json({ ok: false }, 500);
  }
}
