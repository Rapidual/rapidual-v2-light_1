import { create } from "zustand";
import type { Address } from "@rapidual/shared";
import { fetchAddresses } from "@/lib/addresses";
import { listSavedCards, type StripeCard } from "@/lib/payments";
import { cancelOrder, committedBagsFor, fetchLastBagCount } from "@/data/repo";
import { OC_ROUTES } from "@/mock/routes";
import {
  addressInArea,
  MAX_BAGS,
  PICKUP_WINDOWS,
  routeForAddress,
  serviceDays,
  upcomingDays,
  type WindowId,
} from "@/components/booking/model";

export type BookingStep = "review" | "address" | "window" | "bags" | "done";
export type BookingLoad = "idle" | "loading" | "ready" | "error";

interface BookingState {
  load: BookingLoad;
  addresses: Address[];
  addressId: string | null;
  dateISO: string | null;
  windowId: WindowId | null;
  bagCount: number | null;
  bagsMatchLast: boolean;
  card: StripeCard | null;
  step: BookingStep;
  pendingOrderId: string | null;
  setStep: (step: BookingStep) => void;
  setAddress: (id: string) => void;
  setWhen: (dateISO: string, windowId: WindowId) => void;
  setBags: (count: number) => void;
  setPendingOrderId: (id: string | null) => void;
  refresh: () => Promise<void>;
}

function firstOpen(days: { isoDate: string; full: boolean }[]): string | null {
  return days.find((d) => !d.full)?.isoDate ?? null;
}

export const useBooking = create<BookingState>((set, get) => ({
  load: "idle",
  addresses: [],
  addressId: null,
  dateISO: null,
  windowId: null,
  bagCount: null,
  bagsMatchLast: false,
  card: null,
  step: "review",
  pendingOrderId: null,
  setStep: (step) => set({ step }),
  setAddress: (id) => {
    const address = get().addresses.find((a) => a.id === id);
    if (!address || !addressInArea(address)) return;
    const pending = get().pendingOrderId;
    if (pending) void cancelOrder(pending);
    const route = routeForAddress(address, OC_ROUTES);
    const days = route ? serviceDays(route.serviceDay, null) : upcomingDays();
    const current = get().dateISO;
    const dateISO = current && days.some((d) => d.isoDate === current && !d.full) ? current : firstOpen(days);
    set({ addressId: id, dateISO, pendingOrderId: null });
  },
  setWhen: (dateISO, windowId) => {
    const pending = get().pendingOrderId;
    if (pending) void cancelOrder(pending);
    set({ dateISO, windowId, pendingOrderId: null });
  },
  setBags: (count) => {
    const pending = get().pendingOrderId;
    if (pending) void cancelOrder(pending);
    set({
      bagCount: Math.min(MAX_BAGS, Math.max(1, count)),
      bagsMatchLast: false,
      pendingOrderId: null,
    });
  },
  setPendingOrderId: (pendingOrderId) => set({ pendingOrderId }),
  refresh: async () => {
    set({ load: "loading" });
    const [addresses, lastBags, cards] = await Promise.all([
      fetchAddresses(),
      fetchLastBagCount(),
      listSavedCards(),
    ]);
    if (addresses === null) {
      set({ load: "error", addresses: [], card: null });
      return;
    }
    const bookable = addresses.filter(addressInArea);
    const previous = get().addressId;
    const addressId = bookable.some((a) => a.id === previous) ? previous : bookable[0]?.id ?? null;
    const address = addresses.find((a) => a.id === addressId) ?? null;
    const route = address ? routeForAddress(address, OC_ROUTES) : null;
    let committed: Record<string, number> | null = null;
    const seedDays = route ? serviceDays(route.serviceDay, null) : upcomingDays();
    if (route) {
      const rows = await Promise.all(seedDays.map(async (day) => {
        const bags = await committedBagsFor(route.id, day.isoDate);
        return [day.isoDate, bags] as const;
      }));
      if (rows.some(([, bags]) => bags != null)) {
        committed = {};
        for (const [iso, bags] of rows) {
          if (bags != null) committed[iso] = bags;
        }
      }
    }
    const days = route ? serviceDays(route.serviceDay, committed) : upcomingDays();
    const keptDate = get().dateISO;
    const dateISO = keptDate && days.some((d) => d.isoDate === keptDate && !d.full) ? keptDate : firstOpen(days);
    const windowId = get().windowId ?? PICKUP_WINDOWS[0].id;
    const keptBags = get().bagCount;
    const bagCount = keptBags ?? (lastBags != null ? Math.min(MAX_BAGS, lastBags) : null);
    const card = cards?.find((c) => c.isDefault) ?? cards?.[0] ?? null;
    set({
      load: "ready",
      addresses,
      addressId,
      dateISO,
      windowId,
      bagCount,
      bagsMatchLast: bagCount != null && bagCount === lastBags,
      card,
    });
  },
}));
