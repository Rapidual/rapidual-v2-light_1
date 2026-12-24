import { json } from "../_shared/cors.ts";
import { signedByJob } from "../_shared/signedJob.ts";
import { buildEmail, readReport, type EmailConfig } from "./email.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RESEND_URL = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;

export interface Deps {
  secret: string | null;
  config: { apiKey: string | null; to: string | null; from: string | null };
  now: () => Date;
  /** Null when the report was already sent, or another call is sending it. */
  claim: (id: string) => Promise<unknown>;
  finish: (id: string, error: string | null) => Promise<void>;
  send: typeof fetch;
}

function ready(config: Deps["config"]): EmailConfig | null {
  return config.apiKey && config.to && config.from ? { apiKey: config.apiKey, to: config.to, from: config.from } : null;
}

export async function handleRequest(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  const body = await req.text();
  if (!(await signedByJob(body, req.headers.get("x-report-signature"), deps.secret, deps.now()))) {
    return json({ ok: false, code: "forbidden" }, 403);
  }
  const id = (JSON.parse(body) as { claim_id?: unknown }).claim_id;
  if (typeof id !== "string" || !UUID.test(id)) return json({ ok: false, code: "bad_request" }, 400);

  // Checked before claiming, so a missing setting doesn't use up the retries.
  const config = ready(deps.config);
  if (!config) {
    console.warn("email-problem-report: the report is saved, but RESEND_API_KEY, REPORT_EMAIL_TO, or REPORT_EMAIL_FROM is not set");
    return json({ ok: false, code: "not_configured" }, 503);
  }

  let report;
  try {
    report = readReport(await deps.claim(id));
  } catch {
    return json({ ok: false, code: "unavailable" }, 500);
  }
  if (!report) return json({ ok: true, sent: false });

  let error: string | null = null;
  try {
    const response = await deps.send(RESEND_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "rapidual-reports",
        // Resend answers a repeat of this key and body from memory for 24 hours. Retries stop well before that.
        "Idempotency-Key": `problem-report/${report.id}`,
      },
      body: JSON.stringify(buildEmail(report, config)),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    // Only the status is kept. The provider's message can repeat an address.
    if (!response.ok) error = `email provider returned ${response.status}`;
    await response.body?.cancel();
  } catch (e) {
    error = e instanceof DOMException && e.name === "TimeoutError" ? "email provider timed out" : "email provider could not be reached";
  }

  try {
    await deps.finish(report.id, error);
  } catch {
    // The claim runs out in two minutes and the retry repeats the same key.
    return json({ ok: false, code: "unavailable" }, 500);
  }
  if (error) {
    // The report's id and a status. Never an address or what the customer wrote.
    console.warn(`email-problem-report: report ${report.id} is saved, but its email failed: ${error}`);
    return json({ ok: false, code: "send_failed" }, 502);
  }
  return json({ ok: true, sent: true });
}
