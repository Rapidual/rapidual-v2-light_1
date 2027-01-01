import { View } from "react-native";
import Svg, { Circle, Path, Polygon, Rect } from "react-native-svg";
import { Text, useTheme } from "@rapidual/ui";

export const BRAND_NAVY = "#0D1B2B";
export const BRAND_ORANGE = "#F39121";
export const BRAND_BLUE = "#7FB4DB";

/** The Rapidual loop: orange over the top, light blue under the bottom. */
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
      <Svg width={size} height={size} viewBox="0 0 300 300">
        {tile ? <Rect width="300" height="300" rx="66" fill={BRAND_NAVY} /> : null}
        <Path d="M 93.39 125.97 A 61.50 61.50 0 0 1 207.02 126.96" fill="none" stroke={BRAND_ORANGE} strokeWidth={15.4} strokeLinecap="butt" />
        <Circle cx="93.39" cy="125.97" r="7.70" fill={BRAND_ORANGE} />
        <Polygon fill={BRAND_ORANGE} points="214.81,146.25 188.56,124.50 218.60,112.36" />
        <Path d="M 206.61 174.03 A 61.50 61.50 0 0 1 92.98 173.04" fill="none" stroke={BRAND_BLUE} strokeWidth={15.4} strokeLinecap="butt" />
        <Circle cx="206.61" cy="174.03" r="7.70" fill={BRAND_BLUE} />
        <Polygon fill={BRAND_BLUE} points="85.19,153.75 111.44,175.50 81.40,187.64" />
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
