import { supabase } from "@/lib/supabase";
import { readPartner, type MyPartner } from "./data";

export interface PartnerReview extends MyPartner { contact: string; phone: string; commissionBps: number; since: string }

/** Admin: everyone who sells with us, or wants to. Undefined when it didn't load. */
export async function fetchPartners(): Promise<PartnerReview[] | undefined> {
  try {
    const { data, error } = await supabase.from("partners")
      .select("id, name, contact_name, phone, status, review_note, commission_bps, created_at, stores(id, name, category, about, phone, line1, city, zip, lat, lng, status, review_note, store_hours(weekday, opens, closes), store_closed_days(day))")
      .order("created_at", { ascending: false }).limit(200);
    if (error || !Array.isArray(data)) return undefined;
    return data.flatMap((r: Record<string, unknown>) => {
      const p = readPartner(r);
      return p ? [{ ...p, contact: String(r.contact_name ?? ""), phone: String(r.phone ?? ""), commissionBps: Number(r.commission_bps ?? 0), since: String(r.created_at ?? "") }] : [];
    });
  } catch {
    return undefined;
  }
}
/** Something here needs an answer from us. */
export const needsReview = (p: PartnerReview): boolean => p.status === "applied" || (p.status === "approved" && p.stores.some((s) => s.status === "submitted"));

async function review(name: "review_partner" | "review_store", key: "p_partner" | "p_store", id: string, status: string, note: string | null): Promise<string | null> {
  try {
    const { error } = await supabase.rpc(name, { [key]: id, p_status: status, p_note: note });
    if (!error) return null;
    // An admin can't review a store they run. The database's words say so.
    return error.code === "42501" ? error.message : "That didn't save. Try again.";
  } catch {
    return "You're offline. That wasn't saved.";
  }
}
export const reviewPartner = (id: string, status: "approved" | "paused" | "declined", note: string | null) => review("review_partner", "p_partner", id, status, note);
export const reviewStore = (id: string, status: "live" | "returned" | "paused", note: string | null) => review("review_store", "p_store", id, status, note);
