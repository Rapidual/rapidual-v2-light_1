import { View } from "react-native";
import Svg, { Line, Path, Circle } from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@rapidual/ui";

/** Stylized map strip. The pin uses a saved address when one exists. */
export function HomeMap({ lat, lng }: { lat: number | null; lng: number | null }) {
  const { colors } = useTheme();
  const x = lat == null || lng == null ? 180 : 80 + ((lng + 118) / 0.5) * 220;
  const y = lat == null || lng == null ? 90 : 30 + ((33.85 - lat) / 0.45) * 140;
  const pinX = Math.min(300, Math.max(60, x));
  const pinY = Math.min(150, Math.max(40, y));
  return (
    <View className="absolute left-0 right-0 top-0 bg-surface-2" style={{ height: 280 }} accessibilityElementsHidden>
      <Svg width="100%" height="100%" viewBox="0 0 360 220">
        {Array.from({ length: 8 }).map((_, i) => (
          <Line key={`v${i}`} x1={i * 48} y1={0} x2={i * 48 + 20} y2={220} stroke={colors.line} strokeWidth={8} />
        ))}
        {Array.from({ length: 5 }).map((_, i) => (
          <Line key={`h${i}`} x1={0} y1={30 + i * 42} x2={360} y2={46 + i * 42} stroke={colors.surface} strokeWidth={6} />
        ))}
        <Path d={`M40 180 H${pinX - 8} V${pinY + 18}`} stroke={colors.primary} strokeWidth={4} fill="none" />
        <Circle cx={pinX} cy={pinY} r={16} fill={colors.primary} />
      </Svg>
      <View style={{ position: "absolute", left: `${(pinX / 360) * 100}%`, top: pinY - 8, marginLeft: -8 }} pointerEvents="none">
        <Ionicons name="home" size={14} color={colors.onPrimary} />
      </View>
    </View>
  );
}
