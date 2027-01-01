/** Redact customer identifiers before they leave the ops API. */

const PHONE_DIGITS = /\d/g;

export function redactName(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "Customer";
  const first = trimmed.split(/\s+/)[0] ?? "Customer";
  if (first.length <= 1) return `${first}.`;
  return first;
}

export function redactPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.match(PHONE_DIGITS)?.join("") ?? "";
  if (digits.length < 4) return "••••";
  return `•••-•••-${digits.slice(-4)}`;
}

export function redactEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.indexOf("@");
  if (at <= 0) return "•••";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const head = local[0] ?? "•";
  return `${head}•••@${domain}`;
}

export function redactStreet(_line: string | null | undefined): null {
  return null;
}

export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.replace(/-/g, "").slice(0, 8);
}

export function customerLabel(profile: { full_name?: string | null } | null | undefined, userId?: string | null): string {
  const name = redactName(profile?.full_name);
  if (name !== "Customer") return name;
  return userId ? `Customer ${shortId(userId)}` : "Customer";
}

const SECRETISH = /(sk_live|sk_test|whsec_|rk_live|service_role|Bearer\s+[A-Za-z0-9._-]+)/i;

export function containsSecret(value: unknown): boolean {
  if (typeof value === "string") return SECRETISH.test(value);
  if (Array.isArray(value)) return value.some(containsSecret);
  if (value && typeof value === "object") return Object.values(value).some(containsSecret);
  return false;
}

export function assertNoSecrets(value: unknown, label = "payload"): void {
  if (containsSecret(value)) {
    throw new Error(`${label} contained a secret-shaped value`);
  }
}
