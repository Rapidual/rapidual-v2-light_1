import { useEffect } from "react";
import { AccessibilityInfo, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text } from "@rapidual/ui";
import { clockLabel, pacificDate, shortDayLabel } from "@rapidual/shared";
import { useLastSeen } from "@/lib/lastSeen";
import { useColors } from "@/theme/tokens";

/** Just under the status bar and clear of the Dynamic Island while there's no connection. It moves nothing and catches no taps. */
export function OfflinePill({ show: offline }: { show: boolean }) {
  // Something on screen is from last time. Say from when, even if the phone thinks it has a connection.
  const at = useLastSeen((s) => s.at);
  const show = offline || at !== null;
  const from = at === null ? "" : `, from ${pacificDate(new Date(at)) === pacificDate() ? clockLabel(new Date(at)) : shortDayLabel(new Date(at))}`;
  const colors = useColors();
  const { top } = useSafeAreaInsets();
  useEffect(() => {
    if (show) AccessibilityInfo.announceForAccessibility("You're offline.");
  }, [show]);
  if (!show) return null;
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: top > 40 ? top - 8 : top, left: 0, right: 0, alignItems: "center", zIndex: 10 }}>
      <View testID="offline-pill" accessible accessibilityLabel={at === null ? "You're offline" : `You're offline. This is${from.slice(1)}`} className="flex-row items-center rounded-full px-2.5 py-0.5" style={{ backgroundColor: colors.ink }}>
        <Ionicons name="cloud-offline-outline" size={12} color={colors.bg} />
        <Text variant="footnote" maxFontSizeMultiplier={1.3} style={{ color: colors.bg, fontWeight: "700", marginLeft: 6 }}>Offline{from}</Text>
      </View>
    </View>
  );
}
