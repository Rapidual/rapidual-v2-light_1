import { keep } from "@/lib/lastSeen";
import type { BagCustody } from "@rapidual/shared";
import { supabase } from "./supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BagTag {
  id: string;
  tagId: string;
  seq: number;
  custody: BagCustody;
}

/** Tags issued for an order. Null when the order isn't a saved row yet. */
export async function fetchBagTags(orderId: string): Promise<BagTag[] | null> {
  if (!UUID.test(orderId)) return null;
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    const { data, error } = await supabase
      .from("bags")
      .select("id, tag_id, seq, custody")
      .eq("order_id", orderId)
      .order("seq")
      .setHeader(...keep);
    if (error || !data) return null;
    return data.map((row) => ({
      id: row.id as string,
      tagId: row.tag_id as string,
      seq: row.seq as number,
      custody: row.custody as BagCustody,
    }));
  } catch {
    return null;
  }
}
