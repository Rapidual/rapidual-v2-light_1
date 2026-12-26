import { Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useThemeColors } from "@rapidual/ui";
import { useSyncStatus } from "../offline/useSyncStatus";

export function SyncBanner({ onOpen }: { onOpen: () => void }) {
  const status = useSyncStatus();
  const colors = useThemeColors();
  const offline = status.connectivity === "offline";
  const waiting = status.pending;
  if (!offline && waiting === 0 && status.conflicts === 0 && !status.syncing) return null;

  const title = offline
    ? waiting > 0
      ? `Offline · ${waiting} ${waiting === 1 ? "action" : "actions"} saved`
      : "Offline · work will save on this phone"
    : status.syncing
      ? `Syncing ${waiting} ${waiting === 1 ? "action" : "actions"}`
      : waiting > 0
        ? `${waiting} ${waiting === 1 ? "action" : "actions"} waiting to send`
        : `${status.conflicts} ${status.conflicts === 1 ? "stop needs" : "stops need"} a look`;

  return (
    <Pressable
      testID="sync-banner"
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={title}
      className="mx-4 mb-2 flex-row items-center rounded-2xl bg-surface2 px-3 py-2"
    >
      <Ionicons name={offline ? "cloud-offline-outline" : "cloud-upload-outline"} size={18} color={colors.ink2} />
      <Text variant="footnote" className="ml-2 flex-1 text-ink">
        {title}
      </Text>
      <Ionicons name="chevron-forward" size={16} color={colors.ink3} />
    </Pressable>
  );
}
