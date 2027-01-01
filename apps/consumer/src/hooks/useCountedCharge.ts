import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { fetchCountedCharge, type CountedCharge } from "@/data/countedCharge";
import { watchOrder } from "@/lib/orderChannel";

/**
 * The charge WashHQ's count led to. With an order id it follows that order.
 * Without one it is the newest recent charge, and `watchId` names the order
 * in progress, so the card appears while Home is open.
 */
export function useCountedCharge(orderId?: string, watchId?: string): CountedCharge | null {
  const [charge, setCharge] = useState<CountedCharge | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const next = await fetchCountedCharge(orderId);
    if (turn !== latest.current || next === undefined) return;
    setCharge(next);
  }, [orderId]);

  useEffect(() => {
    setCharge(null);
    return () => { latest.current += 1; };
  }, [orderId]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const watching = orderId ?? watchId;
  useEffect(() => (watching ? watchOrder(watching, () => { void load(); }) : undefined), [watching, load]);

  return charge;
}
