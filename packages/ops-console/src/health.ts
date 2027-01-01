import type { HealthCheck, HealthTone, RawStripeEvent, SystemHealth } from "./types.ts";

function toneFromCounts(failed: number, mismatch: number, processingStale: number): HealthTone {
  if (failed > 0 || mismatch > 0) return "fail";
  if (processingStale > 0) return "warn";
  return "ok";
}

export function buildSystemHealth(input: {
  now: Date;
  migrationVersion: string | null;
  stripeEvents: RawStripeEvent[];
  functionReachability: Array<{ name: string; ok: boolean; detail: string }>;
  settingsReadable: boolean;
}): SystemHealth {
  const failed = input.stripeEvents.filter((event) => event.status === "failed").length;
  const mismatch = input.stripeEvents.filter((event) => event.status === "mismatch").length;
  const processingStale = input.stripeEvents.filter((event) => {
    if (event.status !== "processing") return false;
    const at = event.updated_at ?? event.created_at;
    if (!at) return true;
    return input.now.getTime() - new Date(at).getTime() > 10 * 60_000;
  }).length;
  const processed = input.stripeEvents.filter((event) => event.status === "processed").length;

  const checks: HealthCheck[] = [
    {
      id: "settings",
      label: "App settings readable",
      tone: input.settingsReadable ? "ok" : "fail",
      detail: input.settingsReadable ? "app_settings answered" : "app_settings could not be read",
    },
    {
      id: "migrations",
      label: "Migration version",
      tone: input.migrationVersion ? "ok" : "unknown",
      detail: input.migrationVersion
        ? `Latest recorded version ${input.migrationVersion}`
        : "Migration ledger is not readable from this API",
    },
    {
      id: "webhooks",
      label: "Stripe webhook health",
      tone: toneFromCounts(failed, mismatch, processingStale),
      detail: `${processed} processed, ${failed} failed, ${mismatch} mismatch, ${processingStale} stale processing`,
    },
  ];

  for (const fn of input.functionReachability) {
    checks.push({
      id: `fn:${fn.name}`,
      label: `Function ${fn.name}`,
      tone: fn.ok ? "ok" : "fail",
      detail: fn.detail,
    });
  }

  const migrationStatus: HealthTone = input.migrationVersion ? "ok" : "unknown";
  return {
    generatedAt: input.now.toISOString(),
    migrationVersion: input.migrationVersion,
    migrationStatus,
    checks,
  };
}
