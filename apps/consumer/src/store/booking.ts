import { randomUUID } from "expo-crypto";
import { create } from "zustand";
import type { Address } from "@rapidual/shared";
import { fetchAddresses } from "@/lib/addresses";
import { listSavedCards, type StripeCard } from "@/lib/payments";
import { slotStatus } from "@rapidual/logistics-engine";
import { committedBagsFor, fetchLastBagCount } from "@/data/repo";
import { useAbandoned } from "@/store/abandoned";
import { fetchClosedDates, fetchPickupSlots, type ClosedDate, type PickupSlot } from "@/lib/pickupDays";
import {
  canBookAddress,
  futureServiceDates,
  MAX_BAGS,
  PICKUP_WINDOWS,
  type DayOption,
  type WindowId,
} from "@/components/booking/model";

export type BookingStep = "review" | "address" | "window" | "bags" | "done";
export type BookingLoad = "idle" | "loading" | "ready" | "error";
/** Separate from `card`. A failed list is not the same as a customer with no card. */
export type CardLoad = "idle" | "loading" | "ready" | "error";

interface BookingState {
  load: BookingLoad;
  addresses: Address[];
  addressId: string | null;
  dateISO: string | null;
  windowId: WindowId | null;
  bagCount: number | null;
  bagsMatchLast: boolean;
  days: DayOption[];
  /** Windows the server returned. The sheet cannot offer a time that is not here. */
  slots: PickupSlot[];
  /** "error" when the days couldn't be read. That is not the same as having none. */
  daysLoad: "ready" | "error";
  closedDates: ClosedDate[];
  card: StripeCard | null;
  cardLoad: CardLoad;
  /** When all of this was last asked for. */
  loadedAt: number;
  /** Loads it before they open booking, so it opens on a price. */
  warm: () => void;
  step: BookingStep;
  pendingOrderId: string | null;
  setStep: (step: BookingStep) => void;
  setAddress: (id: string) => void;
  setWhen: (dateISO: string, windowId: WindowId) => void;
  setBags: (count: number) => void;
  setPendingOrderId: (id: string | null) => void;
  /** The booking being sent. `unsure`: the answer got lost, so the server may have it. */
  attempt: { key: string; id: string; unsure: boolean } | null;
  /** One id per booking. The same details get the same id, so sending it again can't book twice. */
  bookingId: (key: string) => string;
  settle: (unsure: boolean) => void;
  /** Walks away from a booking the server may have. */
  dropUnsure: () => void;
  refresh: () => Promise<void>;
  /** Asks for the saved card again, on its own. The rest of the pickup stays as it is. */
  refreshCard: () => Promise<CardLoad>;
}

function firstOpen(days: { isoDate: string; full: boolean }[]): string | null {
  return days.find((d) => !d.full)?.isoDate ?? null;
}

/** A pickup day can fill up. After this long, booking waits for a new answer. */
const QUIET_MS = 5 * 60_000;

export const useBooking = create<BookingState>((set, get) => ({
  load: "idle",
  addresses: [],
  addressId: null,
  dateISO: null,
  windowId: null,
  bagCount: null,
  bagsMatchLast: false,
  days: [],
  slots: [],
  daysLoad: "ready",
  closedDates: [],
  card: null,
  cardLoad: "idle",
  loadedAt: 0,
  step: "review",
  pendingOrderId: null,
  attempt: null,
  setStep: (step) => set({ step }),
  setAddress: (id) => {
    const address = get().addresses.find((a) => a.id === id);
    if (!address || !canBookAddress(address)) return;
    const pending = get().pendingOrderId;
    if (pending) void useAbandoned.getState().drop(pending);
    set({ addressId: id, pendingOrderId: null, loadedAt: 0 });
    void get().refresh();
  },
  setWhen: (dateISO, windowId) => {
    const pending = get().pendingOrderId;
    if (pending) void useAbandoned.getState().drop(pending);
    set({ dateISO, windowId, pendingOrderId: null });
  },
  setBags: (count) => {
    const pending = get().pendingOrderId;
    if (pending) void useAbandoned.getState().drop(pending);
    set({
      bagCount: Math.min(MAX_BAGS, Math.max(1, count)),
      bagsMatchLast: false,
      pendingOrderId: null,
    });
  },
  setPendingOrderId: (pendingOrderId) => set({ pendingOrderId }),
  bookingId: (key) => {
    const last = get().attempt;
    if (last?.key === key) return last.id;
    get().dropUnsure();
    const id = randomUUID().toLowerCase();
    set({ attempt: { key, id, unsure: false } });
    return id;
  },
  settle: (unsure) => set((s) => ({ attempt: unsure && s.attempt ? { ...s.attempt, unsure } : null })),
  dropUnsure: () => {
    const last = get().attempt;
    set({ attempt: null });
    if (last?.unsure) void useAbandoned.getState().drop(last.id);
  },
  refreshCard: async () => {
    set({ cardLoad: "loading" });
    const saved = await listSavedCards();
    const cardLoad: CardLoad = saved.ok ? "ready" : "error";
    set({ cardLoad, ...(saved.ok ? { card: saved.cards.find((c) => c.isDefault) ?? saved.cards[0] ?? null } : {}) });
    return cardLoad;
  },
  warm: () => {
    if (get().load === "idle") void get().refresh();
  },
  refresh: async () => {
    // Loaded a few minutes ago for this address? Keep showing it, and quietly check it.
    if (get().load !== "ready" || Date.now() - get().loadedAt > QUIET_MS) set({ load: "loading", cardLoad: "loading" });
    const [addresses, lastBags, savedCards, closedDates] = await Promise.all([
      fetchAddresses(),
      fetchLastBagCount(),
      listSavedCards(),
      fetchClosedDates(),
    ]);
    const cardLoad: CardLoad = savedCards.ok ? "ready" : "error";
    const cards = savedCards.ok ? savedCards.cards : [];
    const card = cards.find((c) => c.isDefault) ?? cards[0] ?? null;
    if (addresses === null && get().load === "ready") { set({ cardLoad }); return; }
    if (addresses === null) {
      set({ load: "error", addresses: [], card: null, cardLoad });
      return;
    }
    const bookable = addresses.filter(canBookAddress);
    const previous = get().addressId;
    const addressId = bookable.some((a) => a.id === previous) ? previous : bookable[0]?.id ?? null;
    const address = addresses.find((a) => a.id === addressId) ?? null;
    let days: DayOption[] = [];
    let slots: PickupSlot[] = [];
    let daysLoad: "ready" | "error" = "ready";
    if (address) {
      const loaded = await fetchPickupSlots(address.id);
      if (loaded === null) daysLoad = "error";
      // The server already leaves out closed days and refuses to book one. This covers a server that doesn't yet.
      const closed = new Set(closedDates.map((day) => day.date));
      slots = (loaded ?? []).filter((slot) => futureServiceDates([slot.serviceDate]).length === 1 && !closed.has(slot.serviceDate));
      const dates = [...new Set(slots.map((slot) => slot.serviceDate))];
      const routeId = slots?.find((slot) => slot.routeId)?.routeId ?? address.routeId ?? null;
      let committed: Record<string, number> | null = null;
      if (routeId && dates.length > 0) {
        const rows = await Promise.all(dates.map(async (isoDate) => {
          const bags = await committedBagsFor(routeId, isoDate);
          return [isoDate, bags] as const;
        }));
        if (rows.some(([, bags]) => bags != null)) {
          committed = {};
          for (const [iso, bags] of rows) {
            if (bags != null) committed[iso] = bags;
          }
        }
      }
      days = dates.map((isoDate) => ({
        isoDate,
        full: committed?.[isoDate] == null ? false : slotStatus(committed[isoDate]).full,
      }));
    }
    const keptDate = get().dateISO;
    const dateISO = keptDate && days.some((d) => d.isoDate === keptDate && !d.full) ? keptDate : firstOpen(days);
    // Keep their window only if that day still has it.
    const offered = PICKUP_WINDOWS.filter((w) => slots.some((slot) => slot.serviceDate === dateISO && slot.windowLabel === w.label));
    const windowId = offered.find((w) => w.id === get().windowId)?.id ?? offered[0]?.id ?? get().windowId ?? PICKUP_WINDOWS[0].id;
    const keptBags = get().bagCount;
    const bagCount = keptBags ?? (lastBags != null ? Math.min(MAX_BAGS, lastBags) : null);
    set({
      load: "ready",
      loadedAt: Date.now(),
      addresses,
      addressId,
      dateISO,
      windowId,
      bagCount,
      bagsMatchLast: bagCount != null && bagCount === lastBags,
      days,
      slots,
      daysLoad,
      closedDates,
      card,
      cardLoad,
    });
  },
}));
