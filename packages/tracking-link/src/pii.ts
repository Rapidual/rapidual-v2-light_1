/**
 * Public tracking never leaks a full name, street, phone, or email.
 * First name + last initial, and neighborhood/ZIP, unless the token is authorized.
 */

const PHONE_RE = /(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

export interface AddressParts {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  zip?: string | null;
  neighborhood?: string | null;
}

export function redactPersonName(fullName: string | null | undefined): string | null {
  const cleaned = (fullName ?? "").replace(PHONE_RE, " ").replace(EMAIL_RE, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const parts = cleaned.split(" ").filter(Boolean);
  const first = parts[0]!;
  if (parts.length === 1) return first;
  const last = parts[parts.length - 1]!;
  const initial = last.charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

export function driverFirstName(fullName: string | null | undefined): string | null {
  const cleaned = (fullName ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.split(" ")[0] ?? null;
}

export function redactAddress(parts: AddressParts, authorized = false): string {
  const city = (parts.city ?? "").trim();
  const zip = (parts.zip ?? "").replace(/\D/g, "").slice(0, 5);
  const neighborhood = (parts.neighborhood ?? "").trim() || city;
  if (authorized) {
    const street = [parts.line1, parts.line2].map((value) => (value ?? "").trim()).filter(Boolean).join(", ");
    return [street, city, zip].filter(Boolean).join(", ") || neighborhood || "Orange County";
  }
  if (neighborhood && zip) return `${neighborhood} ${zip}`;
  if (zip) return zip;
  if (neighborhood) return neighborhood;
  return "Orange County";
}

export function containsForbiddenPii(value: unknown): boolean {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  PHONE_RE.lastIndex = 0;
  EMAIL_RE.lastIndex = 0;
  return PHONE_RE.test(text) || EMAIL_RE.test(text);
}

export function stripContactFields<T extends Record<string, unknown>>(row: T): T {
  const blocked = new Set([
    "phone",
    "email",
    "customer_phone",
    "customer_email",
    "driver_phone",
    "full_name",
    "customer_name",
    "line1",
    "line2",
    "address_line",
    "address",
  ]);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (blocked.has(key)) continue;
    out[key] = value;
  }
  return out as T;
}
