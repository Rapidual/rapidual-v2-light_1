import { isReportIssue, REPORT_ISSUE_LABEL } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";

export interface ProblemReport {
  id: string;
  createdAt: string;
  issue: string;
  /** Settled with a refund or an answer, not with "Mark resolved". */
  bagCount: boolean;
  /** Could be asking for a rewash, a refund, or damage. The case itself says. */
  care: boolean;
  details: string | null;
  photoPath: string | null;
  /** The short number the customer sees. Null when they named no order. */
  orderNumber: string | null;
  storeOrder: boolean;
  customerName: string;
  customerPhone: string | null;
  resolved: boolean;
  /** The founder's email never went out, so this list is the only place it shows. */
  emailFailed: boolean;
}

export type ReportsRead = { ok: true; reports: ProblemReport[] } | { ok: false; message: string };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

export function readReportRow(value: unknown): ProblemReport | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id);
  const createdAt = text(row.created_at);
  if (!id || !createdAt) return null;
  const retail = text(row.retail_order_id);
  const order = text(row.order_id) ?? retail;
  return {
    id,
    createdAt,
    issue: isReportIssue(row.issue) ? REPORT_ISSUE_LABEL[row.issue] : REPORT_ISSUE_LABEL.other,
    bagCount: row.issue === "bag_count",
    care: row.issue === "redo" || row.issue === "damage",
    details: text(row.details),
    photoPath: text(row.photo_path),
    orderNumber: order ? `#${order.slice(-4).toUpperCase()}` : null,
    storeOrder: retail !== null,
    customerName: text(row.customer_name) ?? "Customer",
    customerPhone: text(row.customer_phone),
    resolved: row.status === "resolved",
    emailFailed: row.email_state === "failed",
  };
}

export async function fetchReports(resolved: boolean): Promise<ReportsRead> {
  try {
    const { data, error } = await supabase.rpc("problem_reports", { p_resolved: resolved });
    if (error || !Array.isArray(data)) return { ok: false, message: "Reports didn't load. Try again." };
    return { ok: true, reports: data.flatMap((row) => readReportRow(row) ?? []) };
  } catch {
    return { ok: false, message: "You're offline. Reports will load when you're back." };
  }
}

/** Null when it worked. */
export async function setReportResolved(id: string, resolved: boolean): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("set_report_status", { p_report: id, p_resolved: resolved });
    return error ? "That didn't save. Try again." : null;
  } catch {
    return "You're offline. That didn't save.";
  }
}

export async function reportPhotoUrl(path: string, bucket: "custody-photos" | "feedback-photos" = "custody-photos"): Promise<string | null> {
  try {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 600);
    return error ? null : data.signedUrl;
  } catch {
    return null;
  }
}
