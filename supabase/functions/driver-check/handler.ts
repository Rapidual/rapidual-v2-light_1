import { type CheckrClient, CheckrError, type FoundCheck, readCheck, type StatusUpdate } from "../_shared/backgroundCheck.ts";
import { corsHeaders, json } from "../_shared/cors.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Deps {
  checkr: CheckrClient | null;
  now: () => Date;
  /** The signed-in caller, read from their token. */
  caller: () => Promise<{ id: string; isAdmin: boolean } | null>;
  emailOf: (user: string) => Promise<string | null>;
  /** Takes the turn. The database decides whether this check may start. */
  claim: (user: string, admin: string) => Promise<{ ok: true; candidate: string | null } | { ok: false; code: string }>;
  saveIds: (user: string, candidate: string, invitation: string | null) => Promise<void>;
  find: (user: string) => Promise<FoundCheck | null>;
  save: (update: StatusUpdate) => Promise<void>;
}

const MESSAGE: Record<string, string> = {
  off: "Background checks are off.",
  not_configured: "Checkr isn't connected yet.",
  wrong_mode: "The Checkr key doesn't match the app's setting. One is for tests and the other is live.",
  not_waiting: "This application isn't waiting for review.",
  missing: "Something on this application is missing or has expired.",
  started: "This check has already started.",
  busy: "This check is already starting. Look again in a minute.",
  forbidden: "Another admin has to start this check.",
  no_email: "This account has no email address, so Checkr can't reach them.",
  not_started: "This check hasn't started.",
  no_link: "Open the email Checkr sent you to continue.",
  unavailable: "Checkr didn't answer. Try again in a minute.",
};
const no = (code: string, status = 409) => json({ ok: false, code, message: MESSAGE[code] ?? "That didn't work. Try again." }, status);

/**
 * start:   an admin sends an applicant to Checkr.
 * refresh: an admin asks Checkr where a check stands, in case an update was missed.
 * link:    an applicant gets their own page on Checkr. It is asked for each time and never stored.
 */
export async function handleRequest(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  const caller = await deps.caller();
  if (!caller) return json({ ok: false, code: "forbidden", message: "Sign in first." }, 401);
  let input: { action?: unknown; userId?: unknown };
  try {
    input = (await req.json()) ?? {};
  } catch {
    return json({ ok: false, code: "bad_request" }, 400);
  }
  const { action, userId } = input;
  if (action !== "link" && action !== "start" && action !== "refresh") return json({ ok: false, code: "bad_request" }, 400);
  if (action !== "link" && !caller.isAdmin) return no("forbidden", 403);
  if (action !== "link" && (typeof userId !== "string" || !UUID.test(userId))) return json({ ok: false, code: "bad_request" }, 400);
  if (!deps.checkr) return no("not_configured", 503);
  const user = action === "link" ? caller.id : userId as string;

  try {
    if (action === "start") {
      const email = await deps.emailOf(user);
      if (!email) return no("no_email");
      const turn = await deps.claim(user, caller.id);
      if (!turn.ok) return no(turn.code, turn.code === "forbidden" ? 403 : 409);
      let candidate = turn.candidate;
      if (!candidate) {
        candidate = await deps.checkr.createCandidate(email, user);
        await deps.saveIds(user, candidate, null);
      }
      const invitation = await deps.checkr.createInvitation(candidate);
      await deps.saveIds(user, candidate, invitation.id);
      return json({ ok: true });
    }

    const check = await deps.find(user);
    if (!check?.invitation_id) return no("not_started");
    if (action === "link") {
      if (check.status !== "invited") return no("not_started");
      const invitation = await deps.checkr.invitation(check.invitation_id);
      return invitation.url && invitation.status === "pending" && invitation.candidateId === check.candidate_id ? json({ ok: true, url: invitation.url }) : no("no_link");
    }
    const update = await readCheck(deps.checkr, check, check.report_id ? { report: check.report_id } : { invitation: check.invitation_id }, deps.now);
    if (update) await deps.save(update);
    return json({ ok: true });
  } catch (error) {
    console.warn(`driver-check: ${action}: ${error instanceof CheckrError ? error.message : "the database did not answer"}`);
    return no("unavailable", 502);
  }
}
