import type { NotifyFlags } from "./types.ts";

const OFF: NotifyFlags = { enabled: false, push: false, email: false };

function truthy(value: unknown): boolean {
  return value === true || value === "true" || value === "1" || value === 1;
}

/**
 * Master switch and each channel stay off unless the settings row says true.
 * A missing row is off. Env TXN_NOTIFY_ENABLED can turn the master on for a
 * hosted flip; channels still need their own true, or the env TXN_NOTIFY_PUSH /
 * TXN_NOTIFY_EMAIL, so a half-configured switch cannot send.
 */
export function readNotifyFlags(setting: unknown, env: (name: string) => string | undefined = () => undefined): NotifyFlags {
  const row = setting && typeof setting === "object" ? setting as Record<string, unknown> : {};
  const enabled = truthy(row.enabled) || truthy(env("TXN_NOTIFY_ENABLED"));
  if (!enabled) return OFF;
  return {
    enabled: true,
    push: truthy(row.push) || truthy(env("TXN_NOTIFY_PUSH")),
    email: truthy(row.email) || truthy(env("TXN_NOTIFY_EMAIL")),
  };
}

export function flagsOff(): NotifyFlags {
  return { ...OFF };
}
