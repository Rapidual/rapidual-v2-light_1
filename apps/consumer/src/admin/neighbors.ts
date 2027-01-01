import { OFFLINE } from "@/admin/sameday/data";
import { supabase } from "@/lib/supabase";

export interface NeighborZip { zip: string; joined: number; ordered: number; givenCents: number; stopsNow: number | null; stopsBefore: number | null }
export interface NeighborCase { friendId: string; friend: string; referrer: string; miles: number | null; reason: string | null }
export interface NeighborBoard { terms: { friendCents: number; creditCents: number } | null; joined: number; ordered: number; givenCents: number; usedCents: number; close: number; zips: NeighborZip[]; waiting: NeighborCase[]; refused: NeighborCase[] }
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
export const REASON: Record<string, string> = { same_home: "Same home", same_phone: "Same phone number", same_card: "Same card", limit: "Over the limit for one person", ops: "We said no" };
const cases = (v: unknown): NeighborCase[] => (Array.isArray(v) ? v : []).flatMap((c) => { const id = isRow(c) ? text(c.friend_id) : null; return isRow(c) && id ? [{ friendId: id, friend: text(c.friend) ?? "No name", referrer: text(c.referrer) ?? "No name", miles: num(c.miles), reason: text(c.reason) }] : []; });
export function readNeighbors(v: unknown): NeighborBoard | null {
  if (!isRow(v)) return null;
  const joined = num(v.joined), ordered = num(v.ordered), givenCents = num(v.given_cents), usedCents = num(v.used_cents), close = num(v.close);
  if (joined === null || ordered === null || givenCents === null || usedCents === null || close === null) return null;
  const t = isRow(v.terms) ? v.terms : null, friendCents = num(t?.friend_cents), creditCents = num(t?.credit_cents);
  return { joined, ordered, givenCents, usedCents, close, terms: friendCents !== null && creditCents !== null ? { friendCents, creditCents } : null, waiting: cases(v.waiting), refused: cases(v.refused),
    zips: (Array.isArray(v.zips) ? v.zips : []).flatMap((z) => { const zip = isRow(z) ? text(z.zip) : null; return isRow(z) && zip ? [{ zip, joined: num(z.joined) ?? 0, ordered: num(z.ordered) ?? 0, givenCents: num(z.given_cents) ?? 0, stopsNow: num(z.stops_now), stopsBefore: num(z.stops_before) }] : []; }) };
}
export async function fetchNeighbors(): Promise<NeighborBoard | "old" | null> {
  try {
    const { data, error, status } = await supabase.rpc("neighbor_board");
    return error ? (status === 404 ? "old" : null) : readNeighbors(data);
  } catch {
    return null;
  }
}
export async function decideNeighbor(friendId: string, give: boolean): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("decide_neighbor", { p_friend: friendId, p_give: give });
    return !error ? null : error.hint === "said" ? error.message : "That didn't save. Try again.";
  } catch {
    return OFFLINE;
  }
}
