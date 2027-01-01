import type { CareFlags } from "./types.ts";

export function customerInitials(fullName: string | null | undefined): string {
  const parts = (fullName ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "—";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

export function orderShortCode(orderId: string): string {
  const compact = orderId.replace(/-/g, "").toUpperCase();
  return compact.slice(-4) || "————";
}

export function careFlagsFromPreferences(raw: unknown): CareFlags {
  if (!raw || typeof raw !== "object") return {};
  const prefs = raw as Record<string, unknown>;
  const flags: CareFlags = {};
  if (typeof prefs.detergent === "string") flags.detergent = prefs.detergent;
  if (typeof prefs.fold === "string") flags.fold = prefs.fold;
  if (typeof prefs.waterTemp === "string") flags.waterTemp = prefs.waterTemp;
  if (prefs.starchShirts === true) flags.starchShirts = true;
  if (prefs.separateDelicates === true) flags.separateDelicates = true;
  if (prefs.fold === "hang_dry") flags.hangDry = true;
  if (typeof prefs.notes === "string" && prefs.notes.trim()) flags.notes = prefs.notes.trim();
  return flags;
}

export function careFlagLabels(flags: CareFlags): string[] {
  const labels: string[] = [];
  if (flags.hangDry || flags.fold === "hang_dry") labels.push("Hang dry");
  if (flags.separateDelicates) labels.push("Delicates");
  if (flags.starchShirts) labels.push("Starch");
  if (flags.detergent && flags.detergent !== "standard") labels.push(flags.detergent.replace(/_/g, " "));
  if (flags.waterTemp && flags.waterTemp !== "cold") labels.push(`${flags.waterTemp} wash`);
  if (flags.fold && flags.fold !== "standard" && flags.fold !== "hang_dry") labels.push(flags.fold.replace(/_/g, " "));
  if (flags.notes) labels.push("Note");
  return labels;
}
