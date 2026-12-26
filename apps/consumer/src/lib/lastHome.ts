import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { HomeAddressView } from "@/lib/homeAddress";

/** The pickup address from last time, so Home opens ready to use. The real list replaces it a moment later. */
type Ready = Extract<HomeAddressView, { status: "ready" }>;
export const useLastHome = create<{ userId: string | null; home: Ready | null }>()(
  persist(() => ({ userId: null as string | null, home: null as Ready | null }), { name: "rapidual.last-home", storage: createJSONStorage(() => AsyncStorage) }),
);
export const rememberHome = (userId: string | null, view: HomeAddressView): void => {
  if (userId && view.status === "ready") useLastHome.setState({ userId, home: view });
  else if (view.status === "empty") useLastHome.setState({ userId: null, home: null });
};
export const forgetHome = (): void => { useLastHome.setState({ userId: null, home: null }); };
