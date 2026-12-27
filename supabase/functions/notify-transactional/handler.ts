import { json } from "../_shared/cors.ts";
import { signedByJob } from "../_shared/signedJob.ts";
import { dispatchNotice, type PipelineDeps, type PipelineResult } from "../_shared/notify/pipeline.ts";
import { flagsOff, readNotifyFlags } from "../_shared/notify/flag.ts";
import { isNotifyEvent, type NotifyFacts, type NotifyRequest } from "../_shared/notify/types.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ScanHit {
  request: NotifyRequest;
}

export interface HandlerDeps {
  secret: string | null;
  now: () => Date;
  setting: () => Promise<unknown>;
  env: (name: string) => string | undefined;
  isAdmin: (authorization: string | null) => Promise<boolean>;
  pipeline: (flags: ReturnType<typeof readNotifyFlags>) => PipelineDeps;
  loadOrder: (orderId: string) => Promise<NotifyFacts | null>;
  loadClaim: (claimId: string) => Promise<NotifyFacts | null>;
  scanFeedback: () => Promise<ScanHit[]>;
  scanEscalations: () => Promise<ScanHit[]>;
}

function factsOf(value: unknown): NotifyFacts {
  if (!value || typeof value !== "object") return {};
  const row = value as Record<string, unknown>;
  const facts: NotifyFacts = {};
  const text = (key: keyof NotifyFacts) => {
    if (typeof row[key] === "string") (facts as Record<string, unknown>)[key] = row[key];
  };
  text("orderId");
  text("claimId");
  text("userId");
  text("driverName");
  text("arrivalWindow");
  text("customerEmail");
  text("customerName");
  text("issue");
  text("details");
  text("serviceDate");
  if (typeof row.bagCount === "number") facts.bagCount = row.bagCount;
  return facts;
}

async function authorized(req: Request, body: string, deps: HandlerDeps): Promise<boolean> {
  if (await deps.isAdmin(req.headers.get("Authorization"))) return true;
  return signedByJob(body, req.headers.get("x-notify-signature"), deps.secret, deps.now());
}

async function runOne(deps: HandlerDeps, request: NotifyRequest): Promise<PipelineResult> {
  const flags = readNotifyFlags(await deps.setting(), deps.env);
  return dispatchNotice(deps.pipeline(flags), request);
}

export async function handleRequest(req: Request, deps: HandlerDeps): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  const body = await req.text();
  if (!(await authorized(req, body, deps))) return json({ ok: false, code: "forbidden" }, 403);

  let asked: Record<string, unknown>;
  try {
    asked = JSON.parse(body || "{}") as Record<string, unknown>;
  } catch {
    return json({ ok: false, code: "bad_request" }, 400);
  }

  const flags = readNotifyFlags(await deps.setting(), deps.env);
  const action = typeof asked.action === "string" ? asked.action : "dispatch";

  if (action === "status") {
    return json({ ok: true, flags, dryRun: (deps.env("NOTIFY_DRY_RUN") ?? "") !== "0" });
  }

  if (!flags.enabled) {
    return json({ ok: true, enabled: false, flags: flagsOff(), sent: false, reason: "txn_notify is off" });
  }

  if (action === "scan_feedback" || action === "scan_escalations") {
    const hits = action === "scan_feedback" ? await deps.scanFeedback() : await deps.scanEscalations();
    const results: PipelineResult[] = [];
    for (const hit of hits) results.push(await dispatchNotice(deps.pipeline(flags), hit.request));
    return json({ ok: true, enabled: true, action, count: results.length, results });
  }

  if (action !== "dispatch") return json({ ok: false, code: "bad_request" }, 400);
  if (!isNotifyEvent(asked.event)) return json({ ok: false, code: "bad_request" }, 400);

  const subject = typeof asked.subjectId === "string" ? asked.subjectId
    : typeof asked.orderId === "string" ? asked.orderId
    : typeof asked.claimId === "string" ? asked.claimId
    : null;
  if (!subject || !UUID.test(subject)) return json({ ok: false, code: "bad_request" }, 400);

  let facts = factsOf(asked.facts ?? asked);
  if (asked.event === "report.escalated") {
    const loaded = await deps.loadClaim(subject);
    if (!loaded) return json({ ok: false, code: "not_found" }, 404);
    facts = { ...facts, ...loaded, claimId: subject };
  } else {
    const loaded = await deps.loadOrder(subject);
    if (!loaded) return json({ ok: false, code: "not_found" }, 404);
    facts = { ...facts, ...loaded, orderId: subject };
  }

  const result = await runOne(deps, { event: asked.event, subjectId: subject, facts });
  return json({ ok: true, ...result });
}
