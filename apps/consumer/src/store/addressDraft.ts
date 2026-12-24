import { create } from "zustand";
import type { GeocodeCandidate } from "@rapidual/utils";

export type AddressIntent = "book" | "home";

interface AddressDraftState {
  intent: AddressIntent;
  query: string;
  candidate: GeocodeCandidate | null;
  pin: { lat: number; lng: number } | null;
  label: "Home" | "Work" | "Other";
  unit: string;
  pendingAddressId: string | null;
  setQuery: (query: string) => void;
  begin: (intent: AddressIntent) => void;
  selectCandidate: (candidate: GeocodeCandidate) => void;
  setPin: (pin: { lat: number; lng: number }) => void;
  setLabel: (label: "Home" | "Work" | "Other") => void;
  setUnit: (unit: string) => void;
  setPendingAddressId: (id: string) => void;
  consumePendingAddressId: () => string | null;
}

export const useAddressDraft = create<AddressDraftState>((set, get) => ({
  intent: "book",
  query: "",
  candidate: null,
  pin: null,
  label: "Home",
  unit: "",
  pendingAddressId: null,
  setQuery: (query) => set({ query }),
  begin: (intent) => set({ intent, query: "", candidate: null, pin: null, label: "Home", unit: "" }),
  selectCandidate: (candidate) =>
    set({
      candidate,
      pin: { lat: candidate.lat, lng: candidate.lng },
    }),
  setPin: (pin) => set({ pin }),
  setLabel: (label) => set({ label }),
  setUnit: (unit) => set({ unit }),
  setPendingAddressId: (pendingAddressId) => set({ pendingAddressId }),
  consumePendingAddressId: () => {
    const id = get().pendingAddressId;
    set({ pendingAddressId: null });
    return id;
  },
}));
