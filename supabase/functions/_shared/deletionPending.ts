import { DELETION_PENDING_MESSAGE } from "../../../packages/utils/src/accountDeletion.ts";
import { adminClient } from "./clients.ts";
import { json } from "./cors.ts";

/** 409 when deletion has started. Null when the account can still book or save a card. */
export async function refuseIfDeletionPending(userId: string): Promise<Response | null> {
  const { data, error } = await adminClient
    .from("profiles")
    .select("deletion_pending_at")
    .eq("id", userId)
    .maybeSingle();
  if (error) return json({ ok: false, message: "Could not check the account." }, 503);
  if (data?.deletion_pending_at) return json({ ok: false, message: DELETION_PENDING_MESSAGE }, 409);
  return null;
}
