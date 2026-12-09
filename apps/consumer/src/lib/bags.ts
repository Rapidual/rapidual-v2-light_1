import type { BagCustody } from "@rapidual/shared";
import { bagTagId } from "@rapidual/utils";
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
      .order("seq");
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

/** Display tags for an order that isn't in the database yet. Same format as `public.bag_tag_id`. */
export function fallbackBagTags(orderId: string, count: number): BagTag[] {
  const n = Math.max(1, count);
  return Array.from({ length: n }, (_, i) => ({
    id: `${orderId}-${i + 1}`,
    tagId: bagTagId(orderId, i + 1),
    seq: i + 1,
    custody: "tagged" as const,
  }));
}

/** The sample tracking order is already in the wash, so its tags match that stage. */
export function displayBagTags(orderId: string, count: number): BagTag[] {
  if (orderId === "ord_demo_8821") {
    return [1, 2].map((seq) => ({
      id: `demo-bag-${seq}`,
      tagId: bagTagId(orderId, seq),
      seq,
      custody: "washing" as const,
    }));
  }
  return fallbackBagTags(orderId, count);
}
