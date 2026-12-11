import { create } from "zustand";
import { detachCard, listSavedCards, presentAddCard, setDefaultCard, type StripeCard } from "@/lib/payments";

export type SavedCard = StripeCard;

export type WalletStatus = "idle" | "loading" | "loaded" | "error";

export type CardActionResult = "updated" | "failed" | "unavailable";

interface WalletState {
  cards: SavedCard[];
  status: WalletStatus;
  busy: boolean;
  /** Card id whose default/remove call is in flight. */
  pendingId: string | null;
  hydrate: () => Promise<void>;
  addCard: () => Promise<{ ok: boolean; message: string }>;
  makeDefault: (id: string) => Promise<CardActionResult>;
  remove: (id: string) => Promise<CardActionResult>;
}

/** Drops a list response when a newer hydrate has already started. */
let listGeneration = 0;

export const useWallet = create<WalletState>((set, get) => {
  async function commit(
    id: string,
    run: (paymentMethodId: string) => Promise<boolean>,
    confirmed: () => boolean,
  ): Promise<CardActionResult> {
    const current = get();
    const exists = current.cards.some((card) => card.id === id);
    if (current.status !== "loaded" || current.pendingId || !exists) return "unavailable";
    set({ pendingId: id });
    let ok = false;
    try {
      ok = await run(id);
    } catch {
      ok = false;
    } finally {
      if (get().pendingId === id) set({ pendingId: null });
    }
    if (!ok) return "failed";
    try {
      await get().hydrate();
    } catch {
      return "failed";
    }
    const next = get();
    if (next.status !== "loaded") return "failed";
    return confirmed() ? "updated" : "failed";
  }

  return {
    cards: [],
    status: "idle",
    busy: false,
    pendingId: null,
    hydrate: async () => {
      const generation = ++listGeneration;
      set({ status: "loading", cards: [], pendingId: null });
      const result = await listSavedCards();
      if (generation !== listGeneration) return;
      if (result.ok) set({ cards: result.cards, status: "loaded" });
      else set({ cards: [], status: "error" });
    },
    addCard: async () => {
      set({ busy: true });
      const res = await presentAddCard();
      if (res.ok) await get().hydrate();
      set({ busy: false });
      return res;
    },
    makeDefault: (id) => {
      const card = get().cards.find((item) => item.id === id);
      if (get().status === "loaded" && card?.isDefault && !get().pendingId) return Promise.resolve("updated");
      return commit(
        id,
        setDefaultCard,
        () => get().cards.some((item) => item.id === id && item.isDefault),
      );
    },
    remove: (id) => commit(
      id,
      detachCard,
      () => !get().cards.some((item) => item.id === id),
    ),
  };
});
