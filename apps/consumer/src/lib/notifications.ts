import Constants, { ExecutionEnvironment } from "expo-constants";
import { syncPushRegistration } from "@/lib/push";

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

/** Registers this device after sign-in. No-ops in Expo Go and when push credentials are missing. */
export async function registerForPush(): Promise<boolean> {
  const result = await syncPushRegistration("sign_in");
  return result.ok;
}

/** Schedules a weekly local reminder the morning before a standing pickup. */
export async function schedulePickupReminder(weekday: number, bags: number): Promise<void> {
  if (isExpoGo) return;
  try {
    const N = require("expo-notifications");
    await N.scheduleNotificationAsync({
      content: { title: "Pickup tomorrow", body: `Your standing pickup (${bags} bags) is tomorrow. Need an extra bag?` },
      // SDK 54+ typed trigger; WEEKLY repeats by nature (no `repeats` field).
      trigger: { type: N.SchedulableTriggerInputTypes.WEEKLY, weekday: ((weekday + 6) % 7) + 1, hour: 9, minute: 0 },
    });
  } catch {
    // not available
  }
}
