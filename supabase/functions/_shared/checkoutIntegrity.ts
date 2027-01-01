import { checkoutIntegrityEnabled } from "../../../packages/utils/src/checkoutIntegrity.ts";
import { adminClient } from "./clients.ts";

export { checkoutIntegrityEnabled, clientMoneyFields, laundryAmountUpdateIdempotencyKey, laundrySetupIdempotencyKey } from "../../../packages/utils/src/checkoutIntegrity.ts";

/** Reads app_settings.checkout_integrity. A missing row, a read error, or enabled other than true is off. */
export async function checkoutIntegrityOn(): Promise<boolean> {
  const { data, error } = await adminClient.from("app_settings").select("value").eq("key", "checkout_integrity").maybeSingle();
  if (error) return false;
  return checkoutIntegrityEnabled(data?.value);
}
