import { type CheckrClient, CheckrError, checkrId, type FoundCheck, readCheck, signedByCheckr, type StatusUpdate } from "../_shared/backgroundCheck.ts";
import { json } from "../_shared/cors.ts";

export interface Deps {
  /** Null until Checkr's key and package are set. */
  checkr: { client: CheckrClient; webhookKey: string } | null;
  now: () => Date;
  find: (candidateId: string) => Promise<FoundCheck | null>;
  save: (update: StatusUpdate) => Promise<void>;
}

/**
 * Checkr calls this when a check moves. Its events can arrive late, twice, or out
 * of order, so the event only says what to look at. The status comes from asking
 * Checkr. Anything but a 200 makes Checkr try again, for a day.
 */
export async function handleRequest(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  if (!deps.checkr) return json({ ok: false, code: "not_configured" }, 503);
  const body = await req.text();
  if (!(await signedByCheckr(body, req.headers.get("x-checkr-signature"), deps.checkr.webhookKey))) return json({ ok: false, code: "forbidden" }, 403);

  let object: Record<string, unknown> = {};
  try {
    object = (JSON.parse(body) as { data?: { object?: Record<string, unknown> } }).data?.object ?? {};
  } catch {
    return json({ ok: false, code: "bad_request" }, 400);
  }
  const id = checkrId(object.id);
  const kind = object.object;
  if (!id || (kind !== "report" && kind !== "invitation")) return json({ ok: true, ignored: true });

  try {
    // With "include object" off, an event has no candidate. Ask for it.
    const candidate = checkrId(object.candidate_id) ?? (kind === "report" ? await deps.checkr.client.report(id) : await deps.checkr.client.invitation(id)).candidateId;
    const check = await deps.find(candidate);
    // Someone checked for another job on the same Checkr account.
    if (!check) return json({ ok: true, ignored: true });
    // An old invitation says nothing about the one in use.
    if (kind === "invitation" && check.invitation_id !== id) return json({ ok: true, ignored: true });
    const update = await readCheck(deps.checkr.client, check, kind === "report" ? { report: id } : { invitation: id }, deps.now);
    if (update) await deps.save(update);
    return json({ ok: true });
  } catch (error) {
    console.warn(`checkr-webhook: ${error instanceof CheckrError ? error.message : "the status was not saved"}. Checkr will send it again.`);
    return json({ ok: false, code: "try_again" }, 502);
  }
}
