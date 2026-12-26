import { create } from "zustand";
import { loadDriverRoute, loadWashHq } from "../data/route";
import type { DriverWorld, WashHqPoint } from "../types";

interface RouteState {
  world: DriverWorld;
  driverName: string;
  isDriver: boolean;
  isWashhq: boolean;
  fromCache: boolean;
  error: string | null;
  ready: boolean;
  washHq: WashHqPoint | null;
  hydrate: (userId: string) => Promise<void>;
}

export const useRoute = create<RouteState>((set) => ({
  world: { stops: [], bags: [] },
  driverName: "Driver",
  isDriver: false,
  isWashhq: false,
  fromCache: false,
  error: null,
  ready: false,
  washHq: null,
  hydrate: async (userId) => {
    const [route, washHq] = await Promise.all([loadDriverRoute(userId), loadWashHq()]);
    set({
      world: route.world,
      driverName: route.driverName,
      isDriver: route.isDriver,
      isWashhq: route.isWashhq,
      fromCache: route.fromCache,
      error: route.error,
      washHq,
      ready: true,
    });
  },
}));
