import { ownerId } from "./live";
import { supabase } from "./supabase";
import { saidWhy } from "@/lib/saidWhy";

export const VEHICLES = [
  { id: "car", label: "Car" }, { id: "suv", label: "SUV" }, { id: "van", label: "Van" }, { id: "truck", label: "Truck" },
] as const;
export type VehicleType = (typeof VEHICLES)[number]["id"];

export const DOCUMENTS = [
  { kind: "profile_photo", title: "A photo of you", adminTitle: "Their face", detail: "Your face, no hat or sunglasses" },
  { kind: "license_front", title: "Driver's license, front", adminTitle: "License, front", detail: "All four corners showing" },
  { kind: "license_back", title: "Driver's license, back", adminTitle: "License, back", detail: "All four corners showing" },
  { kind: "insurance", title: "Proof of insurance", adminTitle: "Insurance", detail: "With your name and the dates" },
  { kind: "registration", title: "Vehicle registration", adminTitle: "Registration", detail: "For the vehicle you'll drive" },
] as const;
export type DocumentKind = (typeof DOCUMENTS)[number]["kind"];

export type ApplicationStatus = "draft" | "submitted" | "needs_changes" | "approved" | "declined";

/** Only "clear" can be approved. What each one means is in 0051_driver_checks.sql. */
export const CHECKS = ["not_started", "invited", "pending", "suspended", "clear", "review", "name_mismatch", "incomplete", "not_cleared", "canceled"] as const;
export type CheckStatus = (typeof CHECKS)[number];

export interface DriverApplication {
  userId: string;
  status: ApplicationStatus;
  legalName: string;
  phone: string;
  vehicleType: VehicleType | null;
  make: string;
  model: string;
  year: number | null;
  color: string;
  plate: string;
  licenseExpires: string | null;
  insuranceExpires: string | null;
  backgroundCheck: CheckStatus;
  /** The provider's test server gave this result, so it isn't about a real record. */
  testCheck: boolean;
  note: string | null;
  submittedAt: string | null;
  documents: Partial<Record<DocumentKind, string>>;
}

export type ApplicationRead = { ok: true; open: boolean; application: DriverApplication | null } | { ok: false };

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const day = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const oneOf = <T extends string>(v: unknown, list: readonly T[], or: T): T => list.find((x) => x === v) ?? or;

export function readApplication(value: unknown): DriverApplication | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if (!text(row.user_id)) return null;
  const documents: Partial<Record<DocumentKind, string>> = {};
  for (const doc of Array.isArray(row.driver_documents) ? (row.driver_documents as Record<string, unknown>[]) : []) {
    const kind = DOCUMENTS.find((d) => d.kind === doc.kind)?.kind;
    if (kind && text(doc.storage_path)) documents[kind] = text(doc.storage_path);
  }
  return {
    userId: text(row.user_id),
    status: oneOf(row.status, ["draft", "submitted", "needs_changes", "approved", "declined"] as const, "draft"),
    legalName: text(row.legal_name),
    phone: text(row.phone),
    vehicleType: VEHICLES.find((v) => v.id === row.vehicle_type)?.id ?? null,
    make: text(row.vehicle_make),
    model: text(row.vehicle_model),
    year: typeof row.vehicle_year === "number" ? row.vehicle_year : null,
    color: text(row.vehicle_color),
    plate: text(row.vehicle_plate),
    licenseExpires: day(row.license_expires),
    insuranceExpires: day(row.insurance_expires),
    // Anything new reads as not started, which can't be approved.
    backgroundCheck: oneOf(row.background_check, CHECKS, "not_started"),
    testCheck: row.background_provider === "checkr-test",
    note: text(row.review_note) || null,
    submittedAt: text(row.submitted_at) || null,
    documents,
  };
}

const COLUMNS = "*, driver_documents(kind, storage_path)";

/** This person's own application, and whether new ones are being taken. */
export async function fetchMyApplication(): Promise<ApplicationRead> {
  try {
    const uid = await ownerId();
    if (!uid) return { ok: false };
    const [mine, open] = await Promise.all([
      supabase.from("driver_applications").select(COLUMNS).eq("user_id", uid).maybeSingle(),
      supabase.rpc("driver_applications_open"),
    ]);
    if (mine.error || open.error) return { ok: false };
    return { ok: true, open: open.data === true, application: readApplication(mine.data) };
  } catch {
    return { ok: false };
  }
}

export interface ApplicationFields {
  legalName?: string; phone?: string; vehicleType?: VehicleType; make?: string; model?: string; year?: number; color?: string; plate?: string;
  licenseExpires?: string; insuranceExpires?: string;
}

const OFFLINE = "You're offline. That wasn't saved.";
const REASON: Record<string, string> = {
  closed: "We aren't taking driver applications yet.",
  locked: "This application was already sent, so it can't be changed right now.",
};
const said = (error: { hint?: string | null } | null, fallback: string): string | null => (error ? REASON[error.hint ?? ""] ?? fallback : null);

/** Null when it saved. */
export async function saveApplication(f: ApplicationFields): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("save_driver_application", {
      p_legal_name: f.legalName ?? null, p_phone: f.phone ?? null, p_vehicle_type: f.vehicleType ?? null, p_vehicle_make: f.make ?? null, p_vehicle_model: f.model ?? null,
      p_vehicle_year: f.year ?? null, p_vehicle_color: f.color ?? null, p_vehicle_plate: f.plate ?? null, p_license_expires: f.licenseExpires ?? null, p_insurance_expires: f.insuranceExpires ?? null,
    });
    return said(error, "That didn't save. Check each answer and try again.");
  } catch {
    return OFFLINE;
  }
}

const NO_UPLOAD = "That photo didn't upload. Try again.";

/** True for a JPEG or PNG with something in it. An empty or half-written file would show an admin a blank box. */
export function isPhoto(bytes: ArrayBuffer): boolean {
  const start = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  const jpeg = start[0] === 0xff && start[1] === 0xd8 && start[2] === 0xff;
  const png = start[0] === 0x89 && start[1] === 0x50 && start[2] === 0x4e && start[3] === 0x47;
  return bytes.byteLength > 1024 && (jpeg || png);
}

/** Private folders. Only admins can open what's in them. */
export type DriverBucket = "driver-documents" | "driver-health" | "driver-incidents";
type Uploaded = { path: string } | { problem: string };

/** Puts one photo in the person's private folder. Only admins can open it again. */
export async function uploadDriverPhoto(name: string, uri: string, bucket: DriverBucket = "driver-documents"): Promise<Uploaded> {
  try {
    const uid = await ownerId();
    if (!uid) return { problem: OFFLINE };
    const bytes = await (await fetch(uri)).arrayBuffer();
    if (!isPhoto(bytes)) return { problem: "That photo couldn't be read. Take it again." };
    const png = new Uint8Array(bytes, 0, 1)[0] === 0x89;
    const path = `${uid}/${name}-${Date.now()}.${png ? "png" : "jpg"}`;
    // Not kept in any cache between Storage and an admin's phone.
    const { error } = await supabase.storage.from(bucket).upload(path, bytes, { contentType: png ? "image/png" : "image/jpeg", upsert: false, cacheControl: "0" });
    return error ? { problem: NO_UPLOAD } : { path };
  } catch {
    return { problem: "You're offline. That photo didn't upload." };
  }
}

/** Uploads a photo and puts it on the application. Null when both are done. */
export async function addDocument(kind: DocumentKind, uri: string): Promise<string | null> {
  const sent = await uploadDriverPhoto(kind, uri);
  if ("problem" in sent) return sent.problem;
  try {
    const { error } = await supabase.rpc("add_driver_document", { p_kind: kind, p_path: sent.path });
    return said(error, NO_UPLOAD);
  } catch {
    return "You're offline. That photo didn't upload.";
  }
}

export async function submitApplication(): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("submit_driver_application");
    return said(error, "Something is missing or has expired. Check your answers and try again.");
  } catch {
    return OFFLINE;
  }
}

// ── Admin ──────────────────────────────────────────────────

/** Applications to review, oldest first, or the ones already decided. */
export async function fetchApplications(waiting: boolean): Promise<DriverApplication[] | null> {
  try {
    const { data, error } = await supabase.from("driver_applications").select(COLUMNS)
      .in("status", waiting ? ["submitted"] : ["approved", "declined", "needs_changes"])
      .order(waiting ? "submitted_at" : "reviewed_at", { ascending: waiting }).limit(100);
    return error ? null : (data ?? []).flatMap((row) => readApplication(row) ?? []);
  } catch {
    return null;
  }
}

/** How long a photo's link works. Long enough to load, too short to pass around. */
const LINK_SECONDS = 60;

/** Links for an admin to see photos, in the same order. Null for one that couldn't be opened. */
export async function photoLinks(paths: readonly string[], bucket: DriverBucket = "driver-documents"): Promise<(string | null)[]> {
  if (paths.length === 0) return [];
  try {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrls([...paths], LINK_SECONDS);
    if (error) return paths.map(() => null);
    return paths.map((path) => data.find((d) => d.path === path && !d.error)?.signedUrl || null);
  } catch {
    return paths.map(() => null);
  }
}

export type ChecksMode = "off" | "test" | "live";
/** Whether checks can run. Null when it couldn't be read. */
export async function fetchChecksMode(): Promise<ChecksMode | null> {
  try {
    const { data, error } = await supabase.rpc("driver_checks_mode");
    return error ? null : (["off", "test", "live"] as const).find((m) => m === data) ?? null;
  } catch {
    return null;
  }
}

type CheckAnswer = { ok: true; url: string | null } | { ok: false; message: string };
async function askCheckr(body: { action: "start" | "refresh" | "link"; userId?: string }): Promise<CheckAnswer> {
  try {
    const { data, error } = await supabase.functions.invoke("driver-check", { body });
    let answer: unknown = data;
    if (error) {
      const response = (error as { context?: unknown }).context;
      answer = response instanceof Response ? await response.json().catch(() => null) : null;
    }
    const a = (typeof answer === "object" && answer !== null ? answer : {}) as Record<string, unknown>;
    return a.ok === true ? { ok: true, url: text(a.url) || null } : { ok: false, message: text(a.message) || "That didn't work. Try again in a minute." };
  } catch {
    return { ok: false, message: "You're offline. Try again when you're back." };
  }
}
/** Admin: sends the applicant to Checkr. */
export const startCheck = (userId: string) => askCheckr({ action: "start", userId });
/** Admin: asks Checkr where a check stands now. */
export const refreshCheck = (userId: string) => askCheckr({ action: "refresh", userId });
/** Applicant: their own page on Checkr. */
export const checkLink = () => askCheckr({ action: "link" });

export type Decision = "approved" | "needs_changes" | "declined";

/** Null when the server saved it. Its own reason otherwise. */
export async function reviewApplication(userId: string, decision: Decision, note: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("review_driver_application", { p_user: userId, p_decision: decision, p_note: note || null });
    return error ? saidWhy(error) : null;
  } catch {
    return OFFLINE;
  }
}

// ── A new license or insurance, after approval ─────────────
export type RenewalKind = "license" | "insurance";
export const RENEWALS: Record<RenewalKind, { title: string; photos: readonly string[] }> = {
  license: { title: "Driver's license", photos: ["Front", "Back"] },
  insurance: { title: "Insurance", photos: ["Proof of insurance"] },
};
export interface Renewal { userId: string; name: string; kind: RenewalKind; expires: string; photos: string[]; status: "submitted" | "approved" | "returned"; note: string | null; sentAt: string }

export function readRenewal(value: unknown): Renewal | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const kind = row.kind === "license" || row.kind === "insurance" ? row.kind : null;
  const expires = day(row.expires);
  if (!kind || !expires || !text(row.user_id) || !text(row.sent_at)) return null;
  const owner = row.driver_applications as { legal_name?: unknown } | null | undefined;
  return {
    userId: text(row.user_id), name: text(owner?.legal_name), kind, expires, photos: Array.isArray(row.photos) ? row.photos.filter((p): p is string => typeof p === "string") : [],
    status: oneOf(row.status, ["submitted", "approved", "returned"] as const, "submitted"), note: text(row.review_note) || null, sentAt: text(row.sent_at),
  };
}

const RENEWAL_COLUMNS = "user_id, kind, expires, photos, status, review_note, sent_at, driver_applications(legal_name)";
/** The signed-in driver's own, or every one waiting for an admin. Null when it couldn't be read. */
export async function fetchRenewals(whose: "mine" | "waiting"): Promise<Renewal[] | null> {
  try {
    const uid = await ownerId();
    if (!uid) return null;
    const query = supabase.from("driver_renewals").select(RENEWAL_COLUMNS);
    const { data, error } = await (whose === "mine" ? query.eq("user_id", uid) : query.eq("status", "submitted").order("sent_at").limit(100));
    return error ? null : (data ?? []).flatMap((row) => readRenewal(row) ?? []);
  } catch {
    return null;
  }
}

/** Uploads each photo, then sends them with the new date. Null when it's sent. */
export async function sendRenewal(kind: RenewalKind, expires: string, uris: readonly string[]): Promise<string | null> {
  const paths: string[] = [];
  for (const [i, uri] of uris.entries()) {
    const sent = await uploadDriverPhoto(`${kind}-new-${i + 1}`, uri);
    if ("problem" in sent) return sent.problem;
    paths.push(sent.path);
  }
  try {
    const { error } = await supabase.rpc("send_driver_renewal", { p_kind: kind, p_expires: expires, p_photos: paths });
    return said(error, "That didn't send. Check the date and try again.");
  } catch {
    return OFFLINE;
  }
}

/** Null when the server saved it. Its own reason otherwise. */
export async function reviewRenewal(renewal: Renewal, approve: boolean, note: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("review_driver_renewal", { p_user: renewal.userId, p_kind: renewal.kind, p_sent_at: renewal.sentAt, p_approve: approve, p_note: note || null });
    return error ? saidWhy(error) : null;
  } catch {
    return OFFLINE;
  }
}

/** Whole days from one day to another. Negative once it has passed. */
export const daysUntil = (end: string, from: string): number => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

// ── What someone types ─────────────────────────────────────

/** "3/9/2029" to "2029-03-09". Null for anything that isn't a real day. */
export function parseDay(typed: string): string | null {
  const m = /^\s*(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{4})\s*$/.exec(typed);
  if (!m) return null;
  const [month, date, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(year, month - 1, date));
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === date ? at.toISOString().slice(0, 10) : null;
}

export const showDay = (day: string | null): string => {
  const m = day ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : "";
};

/** Adds the slashes as they type, so a number pad is enough. Their own slashes work too: 3/9/2029. */
export function typeDay(value: string): string {
  const parts = [""];
  for (const c of value) {
    const at = parts.length - 1;
    if (/\d/.test(c)) {
      if (parts[at]!.length < (at < 2 ? 2 : 4)) parts[at] += c;
      else if (at < 2) parts.push(c);
    } else if (parts[at] && at < 2) parts.push("");
  }
  return parts.join("/");
}

export const phoneDigits = (typed: string): string | null => {
  const d = typed.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? d : null;
};
export const showPhone = (digits: string): string => (/^\d{10}$/.test(digits) ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : digits);
