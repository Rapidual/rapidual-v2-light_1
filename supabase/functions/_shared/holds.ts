import { laundry3dsHoldsForCustomer } from "../../../packages/utils/src/charges.ts";
import { recordBackendError } from "./backendErrors.ts";

/**
 * The order's user id decides. A malformed allowlist enables nobody and is recorded.
 */
export async function holdsEnabledForOrderCustomer(customerId: string | null | undefined): Promise<boolean> {
  const decision = laundry3dsHoldsForCustomer({
    flag: Deno.env.get("LAUNDRY_3DS_HOLDS_ENABLED"),
    allowlist: Deno.env.get("LAUNDRY_3DS_HOLDS_ALLOWLIST"),
    customerId,
  });
  if (decision.malformed) {
    await recordBackendError("laundry-3ds-allowlist", decision.reason, {});
    return false;
  }
  return decision.enabled;
}
