import { useEffect } from "react";
import { AccessibilityInfo, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/** Tucked under the status bar while there's no connection. It moves nothing and catches no taps. */
export function OfflinePill({ show }: { show: boolean }) {
  const colors = useColors();
  const { top } = useSafeAreaInsets();
  useEffect(() => {
    if (show) AccessibilityInfo.announceForAccessibility("You're offline.");
  }, [show]);
  if (!show) return null;
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: top > 40 ? top - 9 : top, left: 0, right: 0, alignItems: "center", zIndex: 10 }}>
      <View testID="offline-pill" accessible accessibilityLabel="You're offline" className="flex-row items-center rounded-full px-2.5 py-0.5" style={{ backgroundColor: colors.ink }}>
        <Ionicons name="cloud-offline-outline" size={12} color={colors.bg} />
        <Text variant="footnote" maxFontSizeMultiplier={1.3} style={{ color: colors.bg, fontWeight: "700", marginLeft: 6 }}>Offline</Text>
      </View>
    </View>
  );
}
