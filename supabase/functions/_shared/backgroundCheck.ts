import { signBody } from "./signedJob.ts";
import { secretsEqual } from "../../../packages/utils/src/billing.ts";

/**
 * Background and driving record checks, through Checkr.
 *
 * The applicant types their Social Security and license numbers on Checkr's own
 * page. Rapidual sends Checkr an email address, a work state, and the
 * application's id. It reads back a status. Nothing here logs, returns, or
 * saves a report, a record, or a name from Checkr.
 */
export type CheckStatus = "invited" | "pending" | "suspended" | "clear" | "review" | "name_mismatch" | "incomplete" | "not_cleared" | "canceled";
export type ProviderName = "checkr" | "checkr-test";

const API = { "checkr": "https://api.checkr.com/v1", "checkr-test": "https://api.checkr-staging.com/v1" } as const;
/** The only places an applicant is ever sent. */
const APPLY_HOST = /^([a-z0-9-]+\.)*checkr(-staging)?\.com$/;
const ID = /^[A-Za-z0-9_-]{8,64}$/;
const TIMEOUT_MS = 10_000;

type Row = Record<string, unknown>;
const row = (v: unknown): Row => (typeof v === "object" && v !== null && !Array.isArray(v) ? v as Row : {});
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
export const checkrId = (v: unknown): string | null => (typeof v === "string" && ID.test(v) ? v : null);

export interface CheckrConfig {
  provider: ProviderName;
  apiKey: string;
  /** Checkr signs with the oldest secret key on the account, which may not be the one we call with. */
  webhookKey: string;
  package: string;
}

/** Null until the key and package are set. Without CHECKR_LIVE=true, everything goes to Checkr's test server. */
export function checkrConfig(env: (name: string) => string | undefined): CheckrConfig | null {
  const get = (name: string) => env(name)?.trim() || null;
  const apiKey = get("CHECKR_API_KEY");
  const pack = get("CHECKR_PACKAGE");
  if (!apiKey || !pack) return null;
  return { provider: get("CHECKR_LIVE") === "true" ? "checkr" : "checkr-test", apiKey, webhookKey: get("CHECKR_WEBHOOK_KEY") ?? apiKey, package: pack };
}

/** Holds a status code. Checkr's own message can repeat what someone typed. */
export class CheckrError extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? "Checkr could not be reached" : `Checkr returned ${status}`);
  }
}

export interface CheckrReport { id: string; candidateId: string; createdAt: string | null; status: string | null; result: string | null; adjudication: string | null; canceledParts: boolean; hasDrivingRecord: boolean }
export interface CheckrInvitation { id: string; candidateId: string; status: string | null; url: string | null; reportId: string | null }

export function checkrClient(config: CheckrConfig, send: typeof fetch) {
  const call = async (path: string, body?: Row): Promise<Row> => {
    let response: Response;
    try {
      response = await send(`${API[config.provider]}${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Authorization": `Basic ${btoa(`${config.apiKey}:`)}`, ...(body ? { "Content-Type": "application/json" } : {}) },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new CheckrError(null);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new CheckrError(response.status);
    }
    try {
      return row(await response.json());
    } catch {
      throw new CheckrError(null);
    }
  };
  const need = (v: unknown): string => {
    const id = checkrId(v);
    if (!id) throw new CheckrError(null);
    return id;
  };
  const invitation = (r: Row): CheckrInvitation => {
    let url: string | null = null;
    try {
      const parsed = new URL(text(r.invitation_url) ?? "");
      if (parsed.protocol === "https:" && !parsed.username && APPLY_HOST.test(parsed.hostname)) url = parsed.href;
    } catch { /* No link, so the app says to use Checkr's email. */ }
    return { id: need(r.id), candidateId: need(r.candidate_id), status: text(r.status), url, reportId: checkrId(r.report_id) };
  };
  return {
    provider: config.provider,
    createCandidate: async (email: string, applicationId: string) => need((await call("/candidates", {
      email, custom_id: applicationId, work_locations: [{ country: "US", state: "CA" }],
    })).id),
    createInvitation: async (candidateId: string) => invitation(await call("/invitations", {
      candidate_id: candidateId, package: config.package, work_locations: [{ country: "US", state: "CA" }],
    })),
    invitation: async (id: string) => invitation(await call(`/invitations/${need(id)}`)),
    report: async (id: string): Promise<CheckrReport> => {
      const r = await call(`/reports/${need(id)}`);
      return {
        id: need(r.id), candidateId: need(r.candidate_id), createdAt: text(r.created_at), status: text(r.status), result: text(r.result), adjudication: text(r.adjudication),
        canceledParts: r.includes_canceled === true, hasDrivingRecord: checkrId(r.motor_vehicle_report_id) !== null,
      };
    },
    /** Only to compare with the name on the application. Never saved. */
    candidateName: async (id: string) => {
      const r = await call(`/candidates/${need(id)}`);
      return { first: text(r.first_name) ?? "", last: text(r.last_name) ?? "" };
    },
  };
}
export type CheckrClient = ReturnType<typeof checkrClient>;

const words = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z]+/).filter(Boolean);
/** The first name, and every part of the last name, are on the application. A middle name or suffix may differ. */
export function sameName(applied: string, checked: { first: string; last: string }): boolean {
  const have = new Set(words(applied));
  const first = words(checked.first)[0];
  const last = words(checked.last).filter((w) => !/^(jr|sr|ii|iii|iv)$/.test(w));
  return Boolean(first) && have.has(first!) && last.length > 0 && last.every((w) => have.has(w));
}

/**
 * What a report means here. "clear" takes all of it: finished, a driving record in
 * it, nothing canceled, and either no records or a person's yes on Checkr's site.
 * Anything this doesn't recognize goes to a person.
 */
export function statusFromReport(r: CheckrReport): Exclude<CheckStatus, "invited" | "name_mismatch"> {
  if (r.status === "pending") return "pending";
  if (r.status === "suspended") return "suspended";
  if (r.status === "canceled") return "canceled";
  if (r.status === "dispute") return "review";
  if (r.adjudication === "post_adverse_action") return "not_cleared";
  if (r.adjudication === "pre_adverse_action") return "review";
  if (!r.hasDrivingRecord) return "incomplete";
  if (r.adjudication === "engaged") return "clear";
  if (r.canceledParts) return "incomplete";
  return r.status !== "complete" && r.status !== "clear" ? "review" : r.result === "clear" ? "clear" : "review";
}

export function statusFromInvitation(i: Pick<CheckrInvitation, "status">): "invited" | "pending" | "canceled" {
  return i.status === "completed" ? "pending" : i.status === "pending" ? "invited" : "canceled";
}

export interface FoundCheck { user_id: string; candidate_id: string | null; invitation_id: string | null; report_id: string | null; legal_name: string | null; status: string }
export interface StatusUpdate { user: string; status: CheckStatus; readAt: Date; reportId: string | null; reportCreatedAt: string | null }

/** Asks Checkr where a check stands now. The time is from before we asked, so a slow answer can't replace a newer one. */
export async function readCheck(checkr: CheckrClient, check: FoundCheck, ids: { report?: string | null; invitation?: string | null }, now: () => Date): Promise<StatusUpdate | null> {
  const readAt = now();
  let reportId = ids.report ?? null;
  if (!reportId && ids.invitation) {
    const invitation = await checkr.invitation(ids.invitation);
    if (invitation.candidateId !== check.candidate_id) return null;
    if (!invitation.reportId) return { user: check.user_id, status: statusFromInvitation(invitation), readAt, reportId: null, reportCreatedAt: null };
    reportId = invitation.reportId;
  }
  if (!reportId) return null;
  const report = await checkr.report(reportId);
  if (report.candidateId !== check.candidate_id) return null;
  let status: CheckStatus = statusFromReport(report);
  if (status === "clear" && !sameName(check.legal_name ?? "", await checkr.candidateName(report.candidateId))) status = "name_mismatch";
  return { user: check.user_id, status, readAt, reportId: report.id, reportCreatedAt: report.createdAt };
}

/** X-Checkr-Signature is a hex HMAC-SHA256 of the exact bytes Checkr sent. */
export async function signedByCheckr(body: string, signature: string | null, key: string): Promise<boolean> {
  return signature !== null && secretsEqual(signature.toLowerCase(), await signBody(body, key));
}
