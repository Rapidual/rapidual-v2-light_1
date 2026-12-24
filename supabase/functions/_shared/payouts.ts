import { accountState, type AccountState } from "../../../packages/utils/src/driverPayouts.ts";
import { adminClient, stripe } from "./clients.ts";

/** Whether the key in this function moves real money. Test and restricted test keys don't. */
export const liveKey = (): boolean => /^(sk|rk)_live_/.test(Deno.env.get("STRIPE_SECRET_KEY") ?? "");

export interface PayoutAccount { mode: "off" | "test" | "live"; account: string | null }

export async function payoutAccount(driverId: string): Promise<PayoutAccount> {
  const { data, error } = await adminClient.rpc("payout_account", { p_driver: driverId });
  if (error) throw new Error(error.message);
  return data as PayoutAccount;
}

export async function lookUpAccount(account: string): Promise<AccountState> {
  return accountState(await stripe.accounts.retrieve(account));
}

/** The account we keep. It's the first one saved, if two were made at once. */
export async function saveAccount(driverId: string, account: string, state: AccountState): Promise<string> {
  const { data, error } = await adminClient.rpc("save_payout_account", {
    p_driver: driverId, p_live: liveKey(), p_account: account, p_ready: state.ready, p_needs_info: state.needsInfo,
  });
  if (error || typeof data !== "string") throw new Error(error?.message ?? "account was not saved");
  return data;
}
