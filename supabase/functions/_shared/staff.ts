import { secretsEqual } from "../../../packages/utils/src/billing.ts";
import { adminClient, userClient } from "./clients.ts";
import { json } from "./cors.ts";

/**
 * WashHQ may call with the shared secret (ops tooling, no user JWT) or as a
 * signed-in profile with is_washhq. verify_jwt is off for that function, so
 * this check is the gate.
 */
export async function authorizeWashhq(req: Request): Promise<{ ok: true } | { ok: false; response: Response }> {
  if (secretsEqual(req.headers.get("x-washhq-secret"), Deno.env.get("WASHHQ_FN_SECRET"))) {
    return { ok: true };
  }

  const { data: { user } } = await userClient(req).auth.getUser();
  if (!user) return { ok: false, response: json({ ok: false, message: "Forbidden" }, 403) };
  const { data: prof } = await adminClient.from("profiles").select("is_washhq").eq("id", user.id).maybeSingle();
  if (!prof?.is_washhq) return { ok: false, response: json({ ok: false, message: "Forbidden" }, 403) };
  return { ok: true };
}
