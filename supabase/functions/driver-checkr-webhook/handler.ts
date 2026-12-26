import {
  applyCheckrEvent,
  parseCheckrEvent,
  signedByCheckr,
  type StoredBackgroundCheck,
} from "../../../packages/driver-compliance/src/index.ts";

export interface Deps {
  webhookKey: string | null;
  now: () => Date;
  find: (candidateId: string) => Promise<StoredBackgroundCheck | null>;
  save: (row: StoredBackgroundCheck, eventId: string | null, eventAt: string | null) => Promise<void>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function handleRequest(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  if (!deps.webhookKey) return json({ ok: false, code: "not_configured" }, 503);
  const body = await req.text();
  if (!(await signedByCheckr(body, req.headers.get("x-checkr-signature"), deps.webhookKey))) {
    return json({ ok: false, code: "forbidden" }, 403);
  }

  let event;
  try {
    event = parseCheckrEvent(body);
  } catch {
    return json({ ok: false, code: "bad_request" }, 400);
  }
  if (!event.candidateId) return json({ ok: true, ignored: true });

  try {
    const current = await deps.find(event.candidateId);
    const result = applyCheckrEvent(current, event, deps.now().toISOString());
    if (result.reason === "unknown_candidate" || result.reason === "ignored") return json({ ok: true, ignored: true });
    if (result.applied && result.next) await deps.save(result.next, event.id, event.createdAt);
    return json({ ok: true, applied: result.applied, reason: result.reason });
  } catch {
    return json({ ok: false, code: "try_again" }, 502);
  }
}
