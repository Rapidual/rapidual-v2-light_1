/** What the database hands over for one report. Everything a customer typed is untrusted text. */
export interface Report {
  id: string;
  issue: string;
  details: string | null;
  photoPath: string | null;
  createdAt: string;
  orderId: string | null;
  retailOrderId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
}

export interface EmailConfig { apiKey: string; to: string; from: string }

export interface EmailMessage { from: string; to: string[]; reply_to?: string; subject: string; text: string }

const ISSUES: Record<string, string> = {
  missing: "Missing item",
  damage: "Damaged item",
  redo: "Needs a redo",
  late: "Late delivery",
  other: "Something else",
};

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

export function readReport(value: unknown): Report | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id);
  const issue = text(row.issue);
  const createdAt = text(row.created_at);
  if (!id || !issue || !createdAt) return null;
  return {
    id, issue, createdAt,
    details: text(row.details),
    photoPath: text(row.photo_path),
    orderId: text(row.order_id),
    retailOrderId: text(row.retail_order_id),
    customerName: text(row.customer_name),
    customerPhone: text(row.customer_phone),
    customerEmail: text(row.customer_email),
  };
}

/** One line, for a subject or a label. */
const oneLine = (value: string, max: number) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

/** The same short number the customer sees in the app. */
export const orderNumber = (r: Report): string | null => {
  const id = r.orderId ?? r.retailOrderId;
  return id ? `#${id.slice(-4).toUpperCase()}` : null;
};

/** Plain text only, so nothing a customer types can become a link label or markup. */
export function buildEmail(r: Report, config: EmailConfig): EmailMessage {
  const issue = ISSUES[r.issue] ?? "Something else";
  const order = orderNumber(r);
  const name = r.customerName ? oneLine(r.customerName, 80) : "A customer";
  const when = new Date(r.createdAt).toLocaleString("en-US", {
    timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
  return {
    from: config.from,
    to: [config.to],
    // Replying goes straight to the customer.
    ...(r.customerEmail ? { reply_to: r.customerEmail } : {}),
    subject: `Problem report: ${issue}${order ? `, order ${order}` : ""}`,
    text: [
      `${name} reported a problem.`,
      "",
      `What: ${issue}`,
      `Order: ${order ?? "Not given"}${r.retailOrderId ? " (store order)" : ""}`,
      `When: ${when}`,
      `Email: ${r.customerEmail ?? "Not given"}`,
      `Phone: ${r.customerPhone ? oneLine(r.customerPhone, 40) : "Not given"}`,
      "",
      "In their words:",
      r.details ?? "They didn't add details.",
      "",
      // No link: a retry must send the same bytes, and a customer's photo should need a sign-in.
      `Photo: ${r.photoPath ? "Yes. Open the report in Rapidual to see it." : "None"}`,
      "",
      "Mark it resolved in Rapidual: Account, Admin, Reports.",
    ].join("\n"),
  };
}

/** What a tester sent, from any screen. */
export interface Feedback {
  id: string;
  kind: string;
  message: string;
  screen: string;
  createdAt: string;
  hasPhoto: boolean;
  name: string | null;
  email: string | null;
  phone: string | null;
  context: Record<string, unknown>;
}

const KINDS: Record<string, string> = { problem: "Problem", idea: "Idea", praise: "Praise" };

export function readFeedback(value: unknown): Feedback | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id), message = text(row.message), createdAt = text(row.created_at);
  if (!id || !message || !createdAt) return null;
  return {
    id, message, createdAt, kind: text(row.kind) ?? "problem", screen: text(row.screen) ?? "unknown", hasPhoto: text(row.photo_path) !== null,
    name: text(row.name), email: text(row.email), phone: text(row.phone),
    context: typeof row.context === "object" && row.context !== null ? row.context as Record<string, unknown> : {},
  };
}

const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").map((v) => oneLine(v, 200)).slice(0, 10) : []);

export function buildFeedbackEmail(f: Feedback, config: EmailConfig): EmailMessage {
  const kind = KINDS[f.kind] ?? "Problem";
  const name = f.name ? oneLine(f.name, 80) : "Someone who isn't signed in";
  const when = new Date(f.createdAt).toLocaleString("en-US", {
    timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
  const fact = (key: string) => { const v = f.context[key]; return typeof v === "string" || typeof v === "number" ? oneLine(String(v), 80) : null; };
  const errors = list(f.context.errors), trail = list(f.context.trail);
  return {
    from: config.from,
    to: [config.to],
    // Replying goes straight to the tester.
    ...(f.email ? { reply_to: f.email } : {}),
    subject: `Beta ${kind.toLowerCase()}: ${oneLine(f.message, 60)}`,
    text: [
      f.message,
      "",
      `From: ${name}${f.phone ? `, ${oneLine(f.phone, 40)}` : ""}`,
      `When: ${when}`,
      `Screen: ${oneLine(f.screen, 120)}`,
      `App: ${fact("version") ?? "unknown"}${fact("build") ? ` (${fact("build")})` : ""}`,
      `Phone: ${[fact("device"), fact("os"), f.context.online === false ? "offline at the time" : null].filter(Boolean).join(", ") || "unknown"}`,
      ...(trail.length ? [`Before that: ${trail.join(", ")}`] : []),
      ...(errors.length ? ["", "Errors on the phone just before:", ...errors] : []),
      "",
      f.hasPhoto ? "There's a picture of the screen. See it in Rapidual: Account, Admin, Reports, Feedback." : "Answer it in Rapidual: Account, Admin, Reports, Feedback.",
    ].join("\n"),
  };
}
