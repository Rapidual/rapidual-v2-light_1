import { fetchItemsById, type Order } from "@/sameday/data";
import { useCart } from "@/sameday/cart";

/**
 * Puts an earlier order back in the cart: what they asked for, at the price they paid then. The cart
 * already checks every line against what's for sale now, so it says what's gone and what changed price.
 * With laundry coming that a store is on the way of, delivery with it is already chosen.
 */
export async function repeatOrder(o: Order, laundryComing: boolean): Promise<string | null> {
  // The one they asked for. A swap comes back only when that one isn't sold anymore.
  const asked = o.lines.filter((l) => l.replaces === null && l.itemId !== null);
  if (asked.length === 0) return "Nothing from this order is sold anymore.";
  const swapOf = (id: string) => o.lines.find((l) => l.replaces === id && l.itemId !== null && l.bought !== 0);
  const found = await fetchItemsById([...new Set(o.lines.flatMap((l) => l.itemId ?? []))]);
  if (!found) return "That didn't load. Check your connection and try again.";
  const cart = useCart.getState();
  let added = 0;
  for (const l of asked) {
    const swap = swapOf(l.id), line = found.some((i) => i.id === l.itemId) || !swap ? l : swap, item = found.find((i) => i.id === line.itemId);
    if (item) added += 1;
    const had = cart.lines[line.itemId!]?.qty ?? 0, most = item?.maxQty ?? line.qty;
    cart.set({ id: line.itemId!, chainId: item?.chainId ?? "", name: item?.name ?? line.name, priceCents: line.priceCents, maxQty: most }, Math.min(most, Math.max(had, line.qty)));
  }
  if (added === 0) { useCart.getState().remove(asked.map((l) => l.itemId!)); return "Nothing from this order is sold anymore."; }
  if (laundryComing) useCart.getState().setBundle(true);
  return null;
}
