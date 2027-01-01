import AsyncStorage from "@react-native-async-storage/async-storage";
import type { DispatchWorld } from "@rapidual/utils";
import type { Roles } from "@/lib/modes";
import { ocToday } from "@/staff/lib/ocDate";

const ROUTE = "rapidual.route";
const SHIFT = "rapidual.shift";

export interface SavedRoute { userId: string; date: string; driverName: string; roles: Roles; world: DispatchWorld }

const read = async <T,>(key: string): Promise<Partial<T> | null> => {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Partial<T>) : null;
  } catch {
    return null;
  }
};
const write = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => undefined);

/** Keeps today's own stops and nothing else, so the app can reopen in a garage. It holds addresses, so it goes at sign-out. */
export async function saveRoute(route: Omit<SavedRoute, "date">): Promise<void> {
  const date = ocToday();
  const stops = route.world.stops.filter((s) => s.assignedDriverId === route.userId && s.serviceDate === date);
  const orders = new Set(stops.map((s) => s.orderId));
  await write(ROUTE, { ...route, date, world: { stops, bags: route.world.bags.filter((b) => orders.has(b.orderId)) } });
}

/** Today's route for this driver, or null. Yesterday's is thrown away. */
export async function readRoute(userId: string | null): Promise<SavedRoute | null> {
  const saved = await read<SavedRoute>(ROUTE);
  if (!saved) return null;
  if (saved.date !== ocToday()) {
    void AsyncStorage.removeItem(ROUTE).catch(() => undefined);
    return null;
  }
  return userId && saved.userId === userId && saved.world && saved.roles ? (saved as SavedRoute) : null;
}

export const saveShift = (driverId: string, startedAt: string | null) =>
  startedAt ? write(SHIFT, { driverId, startedAt }) : AsyncStorage.removeItem(SHIFT).catch(() => undefined);

export async function readSavedShift(driverId: string): Promise<string | null> {
  const saved = await read<{ driverId: string; startedAt: string }>(SHIFT);
  return saved?.driverId === driverId ? saved.startedAt ?? null : null;
}

export const forgetRoute = () => Promise.all([ROUTE, SHIFT].map((key) => AsyncStorage.removeItem(key).catch(() => undefined)));
