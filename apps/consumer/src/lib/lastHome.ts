import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { HomeAddressView } from "@/lib/homeAddress";

/** The pickup address from last time, so Home opens ready to use. The real list replaces it a moment later. */
type Ready = Extract<HomeAddressView, { status: "ready" }>;
export const useLastHome = create<{ userId: string | null; home: Ready | null; nowHeight: number | null }>()(
  persist(() => ({ userId: null as string | null, home: null as Ready | null, nowHeight: null as number | null }), { name: "rapidual.last-home", storage: createJSONStorage(() => AsyncStorage) }),
);
export const rememberHome = (userId: string | null, view: HomeAddressView): void => {
  if (userId && view.status === "ready") useLastHome.setState({ userId, home: view });
  else if (view.status === "empty") useLastHome.setState({ userId: null, home: null });
};
/** How tall "Pick up now" was. Home keeps its place next time, so nothing below it jumps while the server is asked. Null when it's off. */
export const rememberNow = (height: number | null): void => { if (useLastHome.getState().nowHeight !== height) useLastHome.setState({ nowHeight: height }); };
export const forgetHome = (): void => { useLastHome.setState({ userId: null, home: null, nowHeight: null }); };
