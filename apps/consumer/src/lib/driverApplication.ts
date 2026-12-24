import { ownerId } from "./live";
import { supabase } from "./supabase";

export const VEHICLES = [
  { id: "car", label: "Car" }, { id: "suv", label: "SUV" }, { id: "van", label: "Van" }, { id: "truck", label: "Truck" },
] as const;
export type VehicleType = (typeof VEHICLES)[number]["id"];

export const DOCUMENTS = [
  { kind: "profile_photo", title: "A photo of you", detail: "Your face, no hat or sunglasses" },
  { kind: "license_front", title: "Driver's license, front", detail: "All four corners showing" },
  { kind: "license_back", title: "Driver's license, back", detail: "All four corners showing" },
  { kind: "insurance", title: "Proof of insurance", detail: "With your name and the dates" },
  { kind: "registration", title: "Vehicle registration", detail: "For the vehicle you'll drive" },
] as const;
export type DocumentKind = (typeof DOCUMENTS)[number]["kind"];

export type ApplicationStatus = "draft" | "submitted" | "needs_changes" | "approved" | "declined";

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
  backgroundCheck: "not_started" | "pending" | "clear" | "review";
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
    backgroundCheck: oneOf(row.background_check, ["not_started", "pending", "clear", "review"] as const, "not_started"),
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

/** Uploads to the private bucket, then puts it on the application. Null when both are done. */
export async function addDocument(kind: DocumentKind, uri: string): Promise<string | null> {
  try {
    const uid = await ownerId();
    if (!uid) return OFFLINE;
    const file = await fetch(uri);
    const bytes = await file.arrayBuffer();
    const path = `${uid}/${kind}-${Date.now()}.jpg`;
    const { error } = await supabase.storage.from("driver-documents").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    if (error) return "That photo didn't upload. Try again.";
    const { error: rowError } = await supabase.rpc("add_driver_document", { p_kind: kind, p_path: path });
    return said(rowError, "That photo didn't upload. Try again.");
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

export async function documentUrl(path: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.storage.from("driver-documents").createSignedUrl(path, 300);
    return error ? null : data.signedUrl;
  } catch {
    return null;
  }
}

export type Decision = "approved" | "needs_changes" | "declined";

/** Null when the server saved it. Its own reason otherwise. */
export async function reviewApplication(userId: string, decision: Decision, note: string, backgroundChecked: boolean): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("review_driver_application", { p_user: userId, p_decision: decision, p_note: note || null, p_background_checked: backgroundChecked });
    return error ? error.message || "That didn't save. Try again." : null;
  } catch {
    return OFFLINE;
  }
}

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
