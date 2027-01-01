import { View } from "react-native";
import Svg, { Path, Polygon, Rect } from "react-native-svg";
import { Text, useTheme } from "@rapidual/ui";

export const BRAND_NAVY = "#0B2545";
export const BRAND_GOLD = "#FFC61E";
export const BRAND_WHITE = "#FFFFFF";

/** The Rapidual loop: gold arrow over the top, white arrow under the bottom. */
export function BrandMark({
  size = 32,
  tile = false,
  testID = "brand-mark",
}: {
  size?: number;
  /** Navy square behind the mark, for places that sit on a light or mixed background. */
  tile?: boolean;
  testID?: string;
}) {
  const radius = tile ? Math.round(size * 0.22) : 0;
  return (
    <View
      testID={testID}
      accessibilityRole="image"
      accessibilityLabel="Rapidual"
      style={{ width: size, height: size, borderRadius: radius, overflow: "hidden" }}
    >
      <Svg width={size} height={size} viewBox="0 0 256 256">
        {tile ? <Rect width="256" height="256" rx="56" fill={BRAND_NAVY} /> : null}
        <Path d="M 58 166 L 58 86 L 86 58 L 150 58" fill="none" stroke={BRAND_GOLD} strokeWidth={30} strokeLinejoin="miter" />
        <Polygon points="142,30 190,58 142,86" fill={BRAND_GOLD} />
        <Path d="M 198 90 L 198 170 L 170 198 L 106 198" fill="none" stroke={BRAND_WHITE} strokeWidth={30} strokeLinejoin="miter" />
        <Polygon points="114,170 66,198 114,226" fill={BRAND_WHITE} />
      </Svg>
    </View>
  );
}

/** Mark plus the Rapidual wordmark, for sign-in and other brand headers. */
export function BrandLockup({ size = 40, testID = "brand-lockup" }: { size?: number; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View testID={testID} className="flex-row items-center" style={{ gap: 10 }} accessible accessibilityLabel="Rapidual">
      <BrandMark size={size} tile />
      <Text variant="title2" style={{ color: colors.ink }}>Rapidual</Text>
    </View>
  );
}
