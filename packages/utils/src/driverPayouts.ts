/**
 * Pays drivers and stores what they're due. No SDK here: the function passes in the database
 * and Stripe, and the tests pass in fakes.
 */
export interface AccountState { ready: boolean; needsInfo: boolean }
export interface DuePayout { payout_id: string; account: string; cents: number; attempt: number }
export type TransferAnswer =
  | { ok: true; id: string }
  /** Stripe said no. Tomorrow is a new try. */
  | { ok: false; refused: true; message: string }
  /** No answer we can trust. */
  | { ok: false; refused: false };

export interface PayoutDeps {
  /** `owner` is a driver, or a store's partner account. */
  accounts: () => Promise<{ owner: string; account: string }[]>;
  /** What Stripe says about an account now. Null when it didn't answer. */
  look: (account: string) => Promise<AccountState | null>;
  saveAccount: (owner: string, account: string, state: AccountState) => Promise<void>;
  claim: () => Promise<DuePayout[]>;
  /** The transfer an earlier try made, or null. Stripe forgets a key after a day, and this runs once a day. */
  find: (payout: DuePayout) => Promise<TransferAnswer | null>;
  transfer: (payout: DuePayout, idempotencyKey: string) => Promise<TransferAnswer>;
  finish: (payout: DuePayout, transferId: string | null, failure: string | null) => Promise<void>;
}

export interface PayoutRun { sent: number; failed: number; unknown: number }

/** Stripe's account, in the two facts we keep. `transfers` is the only capability we ask for. */
export function accountState(account: {
  payouts_enabled?: boolean | null;
  details_submitted?: boolean | null;
  capabilities?: { transfers?: string | null } | null;
  requirements?: { currently_due?: string[] | null; past_due?: string[] | null } | null;
}): AccountState {
  const ready = account.payouts_enabled === true && account.capabilities?.transfers === "active";
  const asked = (account.requirements?.currently_due?.length ?? 0) + (account.requirements?.past_due?.length ?? 0) > 0;
  return { ready, needsInfo: account.details_submitted !== true || asked };
}

export const payoutKey = (p: DuePayout, kind: "driver" | "partner" = "driver"): string => `${kind}-payout:${p.payout_id}:${p.attempt}`;

export async function runPayouts(deps: PayoutDeps, kind: "driver" | "partner" = "driver"): Promise<PayoutRun> {
  // Ask about each account first. One that was closed or paused must not be sent money.
  for (const { owner, account } of await deps.accounts()) {
    const state = await deps.look(account);
    if (state) await deps.saveAccount(owner, account, state);
  }
  const run: PayoutRun = { sent: 0, failed: 0, unknown: 0 };
  for (const payout of await deps.claim()) {
    const answer = (await deps.find(payout)) ?? (await deps.transfer(payout, payoutKey(payout, kind)));
    if (answer.ok) {
      await deps.finish(payout, answer.id, null);
      run.sent += 1;
    } else if (answer.refused) {
      await deps.finish(payout, null, answer.message);
      run.failed += 1;
    } else {
      // It stays claimed, and the next run looks for it before asking again.
      run.unknown += 1;
    }
  }
  return run;
}
