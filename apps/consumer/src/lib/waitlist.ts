import { supabase } from "./supabase";
import { isLive } from "./live";

export type WaitlistJoinResult =
  | { ok: true; status: "created" | "exists"; zip: string }
  | { ok: false; reason: "invalid_email" | "invalid_phone" | "invalid_zip" | "unavailable" };

function parse(value: unknown): WaitlistJoinResult | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const zip = typeof row.zip === "string" ? row.zip : "";
  if (row.status === "created" || row.status === "exists") {
    return { ok: true, status: row.status, zip };
  }
  if (row.status === "invalid") {
    if (row.reason === "phone") return { ok: false, reason: "invalid_phone" };
    if (row.reason === "zip") return { ok: false, reason: "invalid_zip" };
    return { ok: false, reason: "invalid_email" };
  }
  return null;
}

export async function joinWaitlist(input: {
  email: string | null;
  phone: string | null;
  zip: string;
  addressLine: string | null;
  lat: number | null;
  lng: number | null;
}): Promise<WaitlistJoinResult> {
  if (!(await isLive())) return { ok: false, reason: "unavailable" };
  const { data, error } = await supabase.rpc("join_waitlist", {
    p_email: input.email,
    p_phone: input.phone,
    p_zip: input.zip,
    p_address_line: input.addressLine,
    p_lat: input.lat,
    p_lng: input.lng,
  });
  if (error) return { ok: false, reason: "unavailable" };
  return parse(data) ?? { ok: false, reason: "unavailable" };
}

export function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  if (!name || !domain) return email;
  return `${name.slice(0, 1)}•••@${domain}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `••• ••• ${digits.slice(-4)}`;
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function isValidPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 || (digits.length === 11 && digits.startsWith("1"));
}
