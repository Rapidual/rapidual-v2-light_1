import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  ConnectivityMonitor,
  OfflineQueue,
  SyncEngine,
  connectivityFromFlags,
  type DriverAction,
  type QueueStorage,
  type SyncStatus,
} from "@rapidual/driver-offline";
import { driverTransport } from "../data/transport";

const storage: QueueStorage = {
  load: () => AsyncStorage.getItem("rapidual.driver.offline-queue"),
  save: (value) => AsyncStorage.setItem("rapidual.driver.offline-queue", value),
};

export const queue = new OfflineQueue(storage);
export const connectivity = new ConnectivityMonitor("online");

let currentUserId: string | null = null;

export const engine = new SyncEngine({
  queue,
  transport: driverTransport,
  connectivity,
  userId: () => currentUserId,
});

export async function bootOffline(userId: string | null): Promise<void> {
  currentUserId = userId;
  if (!queue.isHydrated()) await queue.hydrate();
  engine.start();
  if (userId) await engine.flush();
}

export function setOfflineUser(userId: string | null): void {
  currentUserId = userId;
}

export function setOnline(online: boolean): void {
  connectivity.set(connectivityFromFlags(online));
}

export async function enqueueAction(userId: string, action: DriverAction) {
  const item = await queue.enqueue(userId, action);
  void engine.flush();
  return item;
}

export function currentStatus(): SyncStatus {
  return engine.status();
}
