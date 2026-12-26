import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { PAGE, fetchProducts, fetchProductsById, fetchStore, fetchStores, searchProducts, type Found, type Product, type ShopSort, type ShopStore, type StorePage } from "@/data/shop";
import { fetchAddresses } from "@/lib/addresses";
import { defaultSavedAddress } from "@/lib/homeAddress";
import { checkCart, type CheckedCart } from "@/lib/shopCart";
import { see, seen } from "@/lib/seen";
import { useBooking } from "@/store/booking";
import { useShopCart } from "@/store/shopCart";

export type Loaded<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

/** Live stores near where they get picked up. Loaded again each time Shop is opened, since stores open and close. */
export function useStores(): { stores: Loaded<ShopStore[]>; reload: () => void; /** Keeps what's on screen while it asks. */ refresh: () => Promise<void> } {
  const home = useBooking((s) => s.addresses.find((a) => a.id === s.addressId));
  const lat = home?.lat, lng = home?.lng;
  const [stores, setStores] = useState<Loaded<ShopStore[]>>(() => { const was = seen<ShopStore[]>("stores"); return was ? { status: "ready", data: was } : { status: "loading" }; });
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = (asked.current += 1);
    // Booking may not have loaded yet, so ask for the address it would start with.
    const near = typeof lat === "number" && typeof lng === "number" ? { lat, lng } : defaultSavedAddress((await fetchAddresses()) ?? []);
    const found = await fetchStores(near ? { lat: near.lat, lng: near.lng } : null);
    if (mine !== asked.current) return;
    if (found) see("stores", found);
    // What's on screen stays when a refresh fails.
    setStores((was) => (found ? { status: "ready", data: found } : was.status === "ready" ? was : { status: "error" }));
  }, [lat, lng]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  return { stores, refresh: load, reload: () => { setStores({ status: "loading" }); void load(); } };
}

/** Results for what they've typed, once they pause. */
export function useProductSearch(query: string, storeId: string | null = null, on = true): { found: Loaded<Found[]> | null; retry: () => void } {
  const typed = query.trim();
  const [tries, setTries] = useState(0);
  const [state, setState] = useState<{ for: string; found: Loaded<Found[]> } | null>(null);
  const active = on && typed.length >= 2;
  const key = `${storeId ?? ""}|${typed}|${tries}`;
  useEffect(() => {
    if (!active) return;
    let current = true;
    const wait = setTimeout(() => {
      void searchProducts(typed, storeId).then((data) => {
        if (current) setState({ for: key, found: data ? { status: "ready", data } : { status: "error" } });
      });
    }, 250);
    return () => { current = false; clearTimeout(wait); };
  }, [active, typed, storeId, key]);
  return { found: !active ? null : state?.for === key ? state.found : { status: "loading" }, retry: () => setTries((n) => n + 1) };
}

export type StoreState = { status: "loading" } | { status: "error" } | { status: "missing" } | { status: "ready"; store: StorePage; products: Product[]; more: "yes" | "no" | "loading" | "error" };

const pageOf = (store: StorePage, products: Product[]): StoreState => ({ status: "ready", store, products: products.map((p) => see(`product:${p.id}`, p)), more: products.length < PAGE ? "no" : "yes" });
/** Starts loading a store as a finger lands on it. The page's own question shares this answer. */
export function readyStore(id: string): void {
  if (seen(`store:${id}`)) return;
  void Promise.all([fetchStore(id), fetchProducts(id, 0)]).then(([store, products]) => { if (store && products) see(`store:${id}`, pageOf(store, products)); });
}

export function useStorePage(id: string, sort: ShopSort = "name"): { state: StoreState; reload: () => void; loadMore: () => void; /** Keeps what's on screen while it asks. */ refresh: () => Promise<void> } {
  const [state, setState] = useState<StoreState>(() => seen<StoreState>(`store:${id}`) ?? { status: "loading" });
  const [tries, setTries] = useState(0);
  const page = useRef(0);
  const busy = useRef(false);
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = (asked.current += 1);
    const [store, products] = await Promise.all([fetchStore(id), fetchProducts(id, 0, sort)]);
    if (mine !== asked.current) return;
    page.current = 0;
    busy.current = false;
    if (store === null) setState({ status: "missing" });
    else if (!store || !products) setState((was) => (was.status === "ready" ? was : { status: "error" }));
    else { const next = pageOf(store, products); setState(sort === "name" ? see(`store:${id}`, next) : next); }
  }, [id, sort]);
  useEffect(() => {
    // What they saw a minute ago shows right away. The new answer replaces it. A new order keeps the old one up until it's here.
    setState((was) => (was.status === "ready" && was.store.id === id ? was : seen<StoreState>(`store:${id}`) ?? { status: "loading" }));
    void load();
    return () => { asked.current += 1; };
  }, [id, load, tries]);
  const loadMore = async () => {
    if (busy.current || state.status !== "ready" || state.more === "no") return;
    busy.current = true;
    const shown = state.store.id;
    setState({ ...state, more: "loading" });
    const mine = asked.current;
    const next = await fetchProducts(id, page.current + 1, sort);
    // They changed the order, or pulled to refresh, while this was on its way.
    if (mine !== asked.current) return;
    busy.current = false;
    setState((s) => {
      if (s.status !== "ready" || s.store.id !== shown) return s;
      if (!next) return { ...s, more: "error" };
      page.current += 1;
      const have = new Set(s.products.map((p) => p.id));
      return { ...s, products: [...s.products, ...next.filter((p) => !have.has(p.id))], more: next.length < PAGE ? "no" : "yes" };
    });
  };
  return { state, refresh: load, reload: () => { setState({ status: "loading" }); setTries((n) => n + 1); }, loadMore: () => void loadMore() };
}

/** The product and store as they were on the page before this one. */
function knownProduct(id: string): Extract<ProductState, { status: "ready" }> | null {
  const product = seen<Product>(`product:${id}`);
  const at = product ? seen<StoreState>(`store:${product.storeId}`) : undefined;
  return product && at?.status === "ready" ? { status: "ready", product, store: at.store } : null;
}

export type ProductState = { status: "loading" } | { status: "error" } | { status: "missing" } | { status: "ready"; product: Product; store: StorePage };

export function useProduct(id: string): { state: ProductState; reload: () => void } {
  const [state, setState] = useState<ProductState>(() => knownProduct(id) ?? { status: "loading" });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let current = true;
    const known = knownProduct(id);
    setState(known ?? { status: "loading" });
    void (async () => {
      // Its store is usually known already, so both are asked for together.
      const [found, early] = await Promise.all([fetchProductsById([id]), known ? fetchStore(known.store.id) : Promise.resolve(null)]);
      const product = found?.[0];
      const store = !product ? null : product.storeId === known?.store.id ? early : await fetchStore(product.storeId);
      if (!current) return;
      if (product) see(`product:${id}`, product);
      if (!found || store === undefined) setState((was) => (was.status === "ready" ? was : { status: "error" }));
      else setState(product && store ? { status: "ready", product, store } : { status: "missing" });
    })();
    return () => { current = false; };
  }, [id, tries]);
  return { state, reload: () => setTries((n) => n + 1) };
}

/** The cart, checked against each store's price and stock every time it's opened. */
export function useCheckedCart(): { cart: Loaded<CheckedCart>; reload: () => void; /** Keeps what's on screen while it asks. */ refresh: () => Promise<void> } {
  const lines = useShopCart((s) => s.lines);
  const ids = Object.keys(lines).sort().join(",");
  const [live, setLive] = useState<Loaded<{ ids: string; products: Product[]; stores: StorePage[] }>>({ status: "loading" });
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = (asked.current += 1);
    const products = await fetchProductsById(ids ? ids.split(",") : []);
    const stores = products ? await Promise.all([...new Set(products.map((p) => p.storeId))].map(fetchStore)) : [];
    if (mine !== asked.current) return;
    // One store that didn't load isn't a store that's gone, so nothing is called sold out on a bad connection.
    const failed = !products || stores.some((s) => s === undefined);
    setLive(failed ? { status: "error" } : { status: "ready", data: { ids, products, stores: stores.flatMap((s) => s ?? []) } });
  }, [ids]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const cart = useMemo<Loaded<CheckedCart>>(() => {
    if (live.status !== "ready") return live;
    // Something just added hasn't been asked about yet. That isn't the same as gone.
    if (Object.keys(lines).some((id) => !live.data.ids.includes(id))) return { status: "loading" };
    return { status: "ready", data: checkCart(lines, live.data.products, live.data.stores) };
  }, [live, lines]);
  return { cart, refresh: load, reload: () => { setLive({ status: "loading" }); void load(); } };
}
