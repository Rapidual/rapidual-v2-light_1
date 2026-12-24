import { useEffect } from "react";
import { AccessibilityInfo, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/** Over every screen while there's no connection. It moves nothing and catches no taps. */
export function OfflinePill({ show }: { show: boolean }) {
  const colors = useColors();
  const { top } = useSafeAreaInsets();
  useEffect(() => {
    if (show) AccessibilityInfo.announceForAccessibility("You're offline.");
  }, [show]);
  if (!show) return null;
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: top + 6, left: 0, right: 0, alignItems: "center", zIndex: 10 }}>
      <View testID="offline-pill" accessible accessibilityLabel="You're offline" className="flex-row items-center rounded-full px-3 py-1.5" style={{ backgroundColor: colors.ink }}>
        <Ionicons name="cloud-offline-outline" size={14} color={colors.bg} />
        <Text variant="footnote" maxFontSizeMultiplier={1.6} style={{ color: colors.bg, fontWeight: "700", marginLeft: 6 }}>Offline</Text>
      </View>
    </View>
  );
}
