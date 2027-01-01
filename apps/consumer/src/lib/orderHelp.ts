import { randomUUID } from "expo-crypto";
import { ask, tell } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
export type HelpTopic = "gate" | "laundry" | "concierge";
export interface Asked { id: string; topic: HelpTopic; text: string; at: string; answer: string | null; done: boolean }
export interface OrderHelpInfo { on: boolean; found: boolean; store: boolean; code: string; /** A driver is still to come. */ gate: boolean; /** Store items they can report. */ items: boolean; asked: Asked[] }
export function readHelp(v: unknown): OrderHelpInfo | null {
  if (!isRow(v) || typeof v.on !== "boolean") return null;
  const asked = (Array.isArray(v.asked) ? v.asked : []).filter(isRow).flatMap((a): Asked[] => {
    const id = text(a.id), at = text(a.at), topic = (["gate", "laundry", "concierge"] as const).find((t) => t === a.topic);
    return id && at && topic ? [{ id, at, topic, text: text(a.text) ?? "", answer: text(a.answer), done: a.done === true }] : [];
  });
  return { on: v.on, found: v.found === true, store: v.store === true, code: text(v.code) ?? "", gate: v.gate === true, items: v.items === true, asked };
}
export const fetchHelp = (id: string) => ask("order_help", readHelp, { p_id: id });
export const newQuestionId = (): string => randomUUID();
/** `requestId` is one question, however many times it takes to send. */
export const askHelp = (id: string, topic: "laundry" | "concierge", words: string, requestId: string) => tell("ask_order_help", { p_id: id, p_topic: topic, p_text: words.trim(), p_request: requestId });
export const changeGate = (id: string, code: string) => tell("change_order_gate", { p_id: id, p_code: code.trim() });
