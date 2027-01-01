import { saidWhy } from "@/lib/saidWhy";
import { supabase } from "@/lib/supabase";

/** What a tester sent, as the admin sees it. */
export interface TesterNote {
  id: string;
  createdAt: string;
  kind: "problem" | "idea" | "praise";
  message: string;
  screen: string;
  photoPath: string | null;
  /** "1.2.0 (31), iOS 26.1" */
  from: string;
  errors: string[];
  name: string;
  phone: string | null;
  answer: string | null;
  /** Someone who wasn't signed in has nowhere to get one. */
  canAnswer: boolean;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function readNote(value: unknown): TesterNote | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const id = text(row.id), message = text(row.message), createdAt = text(row.created_at);
  if (!id || !message || !createdAt) return null;
  const context = (typeof row.context === "object" && row.context !== null ? row.context : {}) as Record<string, unknown>;
  const version = text(context.version), build = text(context.build);
  return {
    id, message, createdAt,
    kind: row.kind === "idea" || row.kind === "praise" ? row.kind : "problem",
    screen: text(row.screen) ?? "unknown",
    photoPath: text(row.photo_path),
    from: [version ? `${version}${build ? ` (${build})` : ""}` : null, text(context.os), context.online === false ? "offline" : null].filter(Boolean).join(", "),
    errors: Array.isArray(context.errors) ? context.errors.filter((e): e is string => typeof e === "string") : [],
    name: text(row.name) ?? "Not signed in",
    phone: text(row.phone),
    answer: text(row.answer),
    canAnswer: row.can_answer === true,
  };
}

export async function fetchNotes(resolved: boolean): Promise<{ ok: true; notes: TesterNote[] } | { ok: false; message: string }> {
  try {
    const { data, error } = await supabase.rpc("feedback_list", { p_resolved: resolved });
    if (error || !Array.isArray(data)) return { ok: false, message: "Feedback didn't load. Try again." };
    return { ok: true, notes: data.flatMap((row) => readNote(row) ?? []) };
  } catch {
    return { ok: false, message: "You're offline. Feedback will load when you're back." };
  }
}

/** Null when it worked. An answer goes to the tester's notifications. */
export async function resolveNote(id: string, resolved: boolean, answer: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("resolve_feedback", { p_id: id, p_resolved: resolved, p_answer: answer.trim() || null });
    return error ? saidWhy(error, "That didn't save. Try again.") : null;
  } catch {
    return "You're offline. That didn't save.";
  }
}
