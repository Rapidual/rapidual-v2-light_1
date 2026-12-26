import type {
  FlagControlPlane,
  FlagTogglePlan,
  FlagToggleReject,
  FlagToggleRequest,
  FlagView,
  RawAppSetting,
} from "./types.ts";

interface FlagSpec {
  id: string;
  key: string;
  path: string | null;
  label: string;
  kind: FlagView["kind"];
  highImpact: boolean;
  confirmPhrase: string | null;
  options?: string[];
  writable: boolean;
  note?: string;
}

export const FLAG_SPECS: FlagSpec[] = [
  { id: "on_demand.enabled", key: "on_demand", path: "enabled", label: "On-demand pickup", kind: "boolean", highImpact: true, confirmPhrase: "TOGGLE ON DEMAND", writable: true, note: "Turns Pick up now on for customers." },
  { id: "on_demand.driver_offers", key: "on_demand", path: "driver_offers", label: "On-demand driver offers", kind: "enum", highImpact: true, confirmPhrase: "TOGGLE DRIVER OFFERS", writable: true, options: ["off", "test", "live"], note: "live sends real offers to every approved driver." },
  { id: "marketplace_open", key: "marketplace_open", path: null, label: "Marketplace open", kind: "boolean", highImpact: true, confirmPhrase: "TOGGLE MARKETPLACE", writable: true },
  { id: "shop.enabled", key: "shop", path: "enabled", label: "Shop checkout", kind: "boolean", highImpact: true, confirmPhrase: "TOGGLE SHOP", writable: true },
  { id: "laundry_care.enabled", key: "laundry_care", path: "enabled", label: "Laundry care requests", kind: "boolean", highImpact: false, confirmPhrase: null, writable: true },
  { id: "checkout_integrity.enabled", key: "checkout_integrity", path: "enabled", label: "Checkout integrity", kind: "boolean", highImpact: true, confirmPhrase: "TOGGLE CHECKOUT INTEGRITY", writable: true },
  { id: "payment_lifecycle.enabled", key: "payment_lifecycle", path: "enabled", label: "Payment lifecycle", kind: "boolean", highImpact: true, confirmPhrase: "TOGGLE PAYMENT LIFECYCLE", writable: true },
  { id: "payment_guard.enabled", key: "payment_guard", path: "enabled", label: "Payment guard", kind: "boolean", highImpact: true, confirmPhrase: "TOGGLE PAYMENT GUARD", writable: true },
  { id: "ops_alerts.enabled", key: "ops_alerts", path: "enabled", label: "Ops alerts", kind: "boolean", highImpact: false, confirmPhrase: null, writable: true },
  { id: "admin_console.enabled", key: "admin_console", path: "enabled", label: "In-app admin console", kind: "boolean", highImpact: false, confirmPhrase: null, writable: true },
  { id: "beta_feedback.enabled", key: "beta_feedback", path: "enabled", label: "Beta feedback", kind: "boolean", highImpact: false, confirmPhrase: null, writable: true },
  { id: "driver_payouts.mode", key: "driver_payouts", path: "mode", label: "Driver payouts", kind: "enum", highImpact: true, confirmPhrase: "TOGGLE DRIVER PAYOUTS", writable: true, options: ["off", "test", "live"] },
  { id: "partner_payouts.mode", key: "partner_payouts", path: "mode", label: "Partner payouts", kind: "enum", highImpact: true, confirmPhrase: "TOGGLE PARTNER PAYOUTS", writable: true, options: ["off", "test", "live"] },
  { id: "routing_insertion.enabled", key: "routing_insertion", path: "enabled", label: "Route insertion ranking", kind: "boolean", highImpact: true, confirmPhrase: "TOGGLE DISPATCH SWITCH", writable: true },
  { id: "routing_dispatch_watchdog.enabled", key: "routing_dispatch_watchdog", path: "enabled", label: "Dispatch watchdog", kind: "boolean", highImpact: true, confirmPhrase: "TOGGLE DISPATCH SWITCH", writable: true },
  { id: "stripe.mode", key: "stripe", path: "mode", label: "Stripe mode", kind: "readonly", highImpact: true, confirmPhrase: null, writable: false, note: "Read from the server key prefix. Live mode is not an app_settings switch." },
  { id: "closed_dates", key: "closed_dates", path: null, label: "Closed dates", kind: "readonly", highImpact: false, confirmPhrase: null, writable: false, note: "Christmas Day and New Year's Day stay closed unless settings change in the database." },
];

function readPath(value: unknown, path: string | null): unknown {
  if (path == null) return value;
  if (!value || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>)[path];
}

function asDisplay(value: unknown, spec: FlagSpec): string | boolean | null {
  if (spec.kind === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === true) return true;
    if (value === "false" || value === false) return false;
    return false;
  }
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (value == null) return null;
  return JSON.stringify(value);
}

function settingValue(settings: RawAppSetting[], key: string): unknown {
  return settings.find((row) => row.key === key)?.value;
}

export function stripeModeFromPrefix(prefix: "sk_test" | "sk_live" | "unset"): "test" | "live" | "unset" {
  if (prefix === "sk_live") return "live";
  if (prefix === "sk_test") return "test";
  return "unset";
}

export function buildFlagControlPlane(
  settings: RawAppSetting[],
  stripePrefix: "sk_test" | "sk_live" | "unset",
): FlagControlPlane {
  const flags: FlagView[] = FLAG_SPECS.map((spec) => {
    let current: string | boolean | null;
    if (spec.id === "stripe.mode") current = stripeModeFromPrefix(stripePrefix);
    else if (spec.id === "closed_dates") {
      const value = settingValue(settings, "closed_dates");
      current = Array.isArray(value)
        ? value.map((row) => (row && typeof row === "object" ? String((row as { date?: unknown }).date ?? "") : "")).filter(Boolean).join(", ")
        : "2026-12-25, 2027-01-01";
    } else if (spec.key === "marketplace_open") {
      const value = settingValue(settings, spec.key);
      current = value === true || value === "true";
    } else {
      current = asDisplay(readPath(settingValue(settings, spec.key), spec.path), spec);
    }
    return {
      id: spec.id,
      key: spec.key,
      path: spec.path,
      label: spec.label,
      kind: spec.kind,
      highImpact: spec.highImpact,
      confirmPhrase: spec.confirmPhrase,
      current,
      options: spec.options ?? null,
      writable: spec.writable,
      note: spec.note ?? null,
    };
  });
  return { flags, stripeMode: stripeModeFromPrefix(stripePrefix) };
}

function writePath(current: unknown, path: string | null, next: unknown): unknown {
  if (path == null) return next;
  const base = current && typeof current === "object" && !Array.isArray(current)
    ? { ...(current as Record<string, unknown>) }
    : {};
  base[path] = next;
  return base;
}

export function planFlagToggle(
  settings: RawAppSetting[],
  request: FlagToggleRequest,
  actorId: string,
  now: Date,
): FlagTogglePlan | FlagToggleReject {
  const spec = FLAG_SPECS.find((row) => row.key === request.key && row.path === request.path);
  if (!spec) return { ok: false, status: 400, error: "That setting is not on the control plane" };
  if (!spec.writable || spec.kind === "readonly") {
    return { ok: false, status: 400, error: "That setting is read-only" };
  }
  if (spec.highImpact) {
    const typed = (request.confirm ?? "").trim();
    if (!spec.confirmPhrase || typed !== spec.confirmPhrase) {
      return { ok: false, status: 409, error: `Type ${spec.confirmPhrase} to confirm this change` };
    }
  }
  if (spec.kind === "boolean" && typeof request.value !== "boolean") {
    return { ok: false, status: 400, error: "This switch only accepts on or off" };
  }
  if (spec.kind === "enum") {
    if (typeof request.value !== "string" || !spec.options?.includes(request.value)) {
      return { ok: false, status: 400, error: "That value is not allowed for this switch" };
    }
  }

  const previousRaw = settingValue(settings, spec.key);
  const previous = spec.key === "marketplace_open"
    ? previousRaw === true || previousRaw === "true"
    : readPath(previousRaw, spec.path);
  const nextStored = spec.key === "marketplace_open"
    ? request.value === true
    : writePath(previousRaw, spec.path, request.value);

  return {
    ok: true,
    key: spec.key,
    path: spec.path,
    nextValue: nextStored,
    previous,
    highImpact: spec.highImpact,
    audit: {
      at: now.toISOString(),
      actorId,
      key: spec.key,
      path: spec.path,
      previous,
      next: request.value,
      highImpact: spec.highImpact,
    },
  };
}
