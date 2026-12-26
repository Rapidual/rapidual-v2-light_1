import { guardMessage, readPaymentGuard, recoveryFor, type GuardCode } from "../../../packages/utils/src/paymentGuard.ts";
import { adminClient } from "./clients.ts";

export async function paymentGuardSettings() {
  const { data, error } = await adminClient.from("app_settings").select("value").eq("key", "payment_guard").maybeSingle();
  if (error) return readPaymentGuard(null);
  return readPaymentGuard(data?.value ?? null);
}

/** Null when the switch is off or the attempt is allowed. A read error leaves the switch off. */
export async function refuseIfGuarded(userId: string, kind: "promo" | "order", detail: string): Promise<{ code: GuardCode; message: string } | null> {
  const settings = await paymentGuardSettings();
  if (!settings.enabled) return null;
  const { data, error } = await adminClient.rpc("check_payment_guard", { p_user: userId, p_kind: kind, p_detail: detail });
  if (error || !data || typeof data !== "object") return null;
  const code = (data as { code?: unknown }).code;
  if (code === "promo_velocity" || code === "duplicate_order") {
    return { code, message: guardMessage(code) };
  }
  return null;
}

export async function refuseIfCardBlocked(userId: string): Promise<{ code: GuardCode; message: string } | null> {
  const settings = await paymentGuardSettings();
  if (!settings.enabled) return null;
  const { data, error } = await adminClient.rpc("card_failures_blocked", { p_user: userId });
  if (error || data !== true) return null;
  return { code: "card_failure_velocity", message: guardMessage("card_failure_velocity") };
}

export async function recordCardFailure(userId: string, detail: string): Promise<void> {
  const settings = await paymentGuardSettings();
  if (!settings.enabled) return;
  await adminClient.rpc("record_card_failure", { p_user: userId, p_detail: detail });
}

export async function recoveryWhenGuarded(status: string, errorCode?: string | null) {
  const settings = await paymentGuardSettings();
  if (!settings.enabled) return null;
  const recovery = recoveryFor(status, errorCode);
  if (recovery.recover === "none") return null;
  return recovery;
}

/** Adds recover and retryable only while the switch is on. The existing body stays otherwise. */
export async function withGuardRecovery(body: Record<string, unknown>, status: string, errorCode?: string | null): Promise<Record<string, unknown>> {
  const recovery = await recoveryWhenGuarded(status, errorCode);
  if (!recovery) return body;
  return { ...body, recover: recovery.recover, retryable: recovery.retryable };
}
