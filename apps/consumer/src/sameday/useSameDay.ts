import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { fetchItems, fetchItemsById, fetchLaundryRun, fetchShop, fetchSome, searchItems, type Item, type LaundryRun, type Shop } from "./data";
import { seen } from "@/lib/seen";
import { useCart } from "./cart";

export type Load<T> = { status: "loading" | "error" } | { status: "ready"; data: T };
const LOADING = { status: "loading" } as const, FAILED = { status: "error" } as const;

/** One answer for every screen that asks. Null once the server says it has no Same-Day Stores. */
const useShared = create<{ shop: Shop | null | undefined; run: LaundryRun | null; at: number; failed: boolean }>(() => ({ shop: undefined, run: null, at: 0, failed: false }));
/** The last answer, kept on the phone, so the Shop tab doesn't come and go each time the app opens. */
const useNone = create<{ none: boolean }>()(persist((): { none: boolean } => ({ none: false }), { name: "rapidual.no-stores", storage: createJSONStorage(() => AsyncStorage) }));
const anyStore = (shop: Shop | null): boolean => (shop?.chains.length ?? 0) > 0;
/** False once the server says no store is open to this person. Then nothing on Home, in Orders, or in the tabs leads to an empty shop. */
export function useStoresShown(): boolean {
  const shop = useShared((s) => s.shop), none = useNone((s) => s.none);
  return shop === undefined ? !none : anyStore(shop);
}
export const forgetSameDay = (): void => { useShared.setState({ shop: undefined, run: null, at: 0, failed: false }); useNone.setState({ none: false }); };
export async function refreshShop(): Promise<void> {
  const [shop, run] = await Promise.all([fetchShop(), fetchLaundryRun()]);
  if (shop !== undefined && useNone.getState().none === anyStore(shop)) useNone.setState({ none: !anyStore(shop) });
  useShared.setState((s) => ({ shop: shop === undefined ? s.shop : shop, run: run === undefined ? s.run : run, failed: shop === undefined && s.shop === undefined, at: shop === undefined ? s.at : Date.now() }));
}
/** The stores, the hours, and the laundry run. Asked for again after a minute, or a pull. */
export function useShop(): { shop: Load<Shop | null>; run: LaundryRun | null; retry: () => void } {
  const { shop, run, failed } = useShared();
  useFocusEffect(useCallback(() => { if (Date.now() - useShared.getState().at > 60_000) void refreshShop(); }, []));
  const retry = useCallback(() => { useShared.setState({ failed: false }); void refreshShop(); }, []);
  return { shop: shop !== undefined ? { status: "ready", data: shop } : failed ? FAILED : LOADING, run, retry };
}
export const joinedPharmacy = (): void => useShared.setState((s) => (s.shop ? { shop: { ...s.shop, waitingForPharmacy: true } } : s));

/** Loads once for each key. What's on screen stays when a refresh fails. */
function useLoad<T>(key: string, get: () => Promise<T | undefined>): { state: Load<T>; retry: () => void } {
  const cached = seen<T>(key);
  const [held, setHeld] = useState<{ key: string; state: Load<T> }>(() => (cached !== undefined ? { key, state: { status: "ready", data: cached } } : { key: "", state: LOADING }));
  const latest = useRef(get), [tries, setTries] = useState(0);
  useEffect(() => { latest.current = get; });
  useEffect(() => {
    let current = true;
    void latest.current().then((data) => { if (current) setHeld((was) => (data !== undefined ? { key, state: { status: "ready", data } } : was.key === key && was.state.status === "ready" ? was : { key, state: FAILED })); });
    return () => { current = false; };
  }, [key, tries]);
  const ready = held.key === key ? held.state : cached !== undefined ? { status: "ready" as const, data: cached } : LOADING;
  return { state: ready, retry: () => { setHeld({ key, state: LOADING }); setTries((n) => n + 1); } };
}
export const useItems = (chainId: string) => useLoad(`chain:${chainId}`, () => fetchItems(chainId));
export const useSome = (on: boolean) => useLoad(`some:${on}`, async () => (on ? fetchSome() : []));
export const useItem = (id: string) => useLoad(`item:${id}`, async () => { const found = await fetchItemsById([id]); return found && (found[0] ?? seen<Item>(`item:${id}`) ?? null); });

/** Waits for a pause in the typing. Null while there's nothing to look for. */
export function useItemSearch(typed: string): { state: Load<Item[]> | null; retry: () => void } {
  const [term, setTerm] = useState("");
  useEffect(() => { const wait = setTimeout(() => setTerm(typed.trim()), 250); return () => clearTimeout(wait); }, [typed]);
  const { state, retry } = useLoad(`find:${term}`, () => searchItems(term));
  return { state: typed.trim().length < 2 ? null : term !== typed.trim() ? LOADING : state, retry };
}

export interface CheckedLine { item: Item; qty: number; /** What it cost when they added it, if that's changed. */ was: number | null }
/** The cart against what's really for sale. */
export function useCheckedCart(): { state: Load<{ lines: CheckedLine[]; gone: { id: string; name: string }[]; over: { id: string; name: string; maxQty: number }[] }>; retry: () => void; refresh: () => Promise<void> } {
  const lines = useCart((s) => s.lines), ids = Object.keys(lines).sort().join();
  const [found, setFound] = useState<{ ids: string; items: Item[] | null }>({ ids: "", items: null });
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    const items = await fetchItemsById(ids ? ids.split(",") : []);
    setFailed(items === undefined);
    if (items) setFound({ ids, items });
  }, [ids]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  // Taking one out needs no new answer. Every line left was in the last one.
  const known = found.items && ids.split(",").every((id) => found.ids.split(",").includes(id)) ? found.items : null;
  if (!known) return { state: failed ? FAILED : LOADING, retry: () => { setFailed(false); void refresh(); }, refresh };
  const by = new Map(known.map((i) => [i.id, i]));
  return {
    state: { status: "ready", data: {
      lines: Object.entries(lines).flatMap(([id, l]) => { const item = by.get(id); return item ? [{ item, qty: l.qty, was: item.priceCents === l.seenCents ? null : l.seenCents }] : []; }).sort((a, b) => a.item.name.localeCompare(b.item.name)),
      gone: Object.entries(lines).flatMap(([id, l]) => (by.has(id) ? [] : [{ id, name: l.name }])),
      over: Object.entries(lines).flatMap(([id, l]) => { const item = by.get(id); return item && l.qty > item.maxQty ? [{ id, name: item.name, maxQty: item.maxQty }] : []; }),
    } },
    retry: () => void refresh(), refresh,
  };
}
