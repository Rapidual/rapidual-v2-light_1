import { OFFLINE } from "@/admin/sameday/data";
import { supabase } from "@/lib/supabase";

/** `you`: only for whoever's looking. `some`: only for other people, by name. */
export type SwitchState = "on" | "off" | "you" | "some";
export interface AdminSwitch { key: string; title: string; says: string; state: SwitchState; testers: number; /** One person can have it first. */ tries: boolean; /** What only a person can check. */ asks: string | null; /** What the server says isn't there yet. */ missing: string[]; changed: { at: string; by: string } | null }

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const STATES: readonly string[] = ["on", "off", "you", "some"];
const isState = (v: unknown): v is SwitchState => typeof v === "string" && STATES.includes(v);

export function readSwitch(v: unknown): AdminSwitch | null {
  if (!isRow(v)) return null;
  const key = text(v.key), title = text(v.title), state = v.state, c = isRow(v.changed) ? v.changed : null, at = text(c?.at);
  if (!key || !title || !isState(state)) return null;
  return { key, title, state, says: text(v.says) ?? "", testers: typeof v.testers === "number" ? v.testers : 0, tries: v.tries === true, asks: text(v.asks), missing: (Array.isArray(v.missing) ? v.missing : []).flatMap((m) => text(m) ?? []), changed: at ? { at, by: text(c?.by) ?? "Someone" } : null };
}
export async function fetchSwitches(): Promise<AdminSwitch[] | "old" | null> {
  try {
    const { data, error, status } = await supabase.rpc("switch_board");
    if (error) return status === 404 ? "old" : null;
    return Array.isArray(data) ? data.flatMap((r) => readSwitch(r) ?? []) : null;
  } catch {
    return null;
  }
}
/** The switch as it is now, or why it didn't change. */
export async function setSwitch(key: string, to: "off" | "you" | "on"): Promise<AdminSwitch | string> {
  try {
    const { data, error } = await supabase.rpc("set_switch", { p_key: key, p_to: to });
    if (error) return error.hint === "said" ? error.message : "That didn't save. Try again.";
    return readSwitch(data) ?? "That didn't save. Try again.";
  } catch {
    return OFFLINE;
  }
}
export function stateWords(s: AdminSwitch): string {
  if (s.state === "on") return "On";
  if (s.state === "you") return s.testers > 1 ? `You and ${s.testers - 1} more` : "Just you";
  if (s.state === "some") return s.testers === 1 ? "One person" : `${s.testers} people`;
  return s.missing.length > 0 ? "Not ready" : "Off";
}
