import type { ComponentProps } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useTheme, type ColorScheme } from "@rapidual/ui";
import type { ManifestStop, StopKind } from "@rapidual/shared";
import { useColors } from "@/theme/tokens";
import type { PlannedKind } from "@/staff/route/plan";

type Icon = ComponentProps<typeof Ionicons>["name"];

/**
 * Five kinds of stop, told apart three ways so no one has to rely on color:
 * the picture, the shape (round for laundry, square for a store order), and the
 * fill (an outline is something to pick up, a solid mark is something to drop).
 */
export interface KindLook { name: string; icon: Icon; round: boolean; drop: boolean }
export const KINDS: Record<PlannedKind, KindLook> = {
  laundry_pickup: { name: "Laundry pickup", icon: "basket", round: true, drop: false },
  laundry_return: { name: "Laundry return", icon: "home", round: true, drop: true },
  retail_store_pickup: { name: "Store pickup", icon: "storefront", round: false, drop: false },
  retail_dropoff: { name: "Customer drop", icon: "bag-handle", round: false, drop: true },
  depot_unload: { name: "Drop at WashHQ", icon: "water", round: true, drop: true },
};

/** `line` is the outline, `fill` what's inside it, and `ink` the picture or number on that. Yellow can't be an outline on white, so by day laundry is navy. */
export interface KindPaint { line: string; fill: string; ink: string }
const pair = (line: string, hollow: string, fill: string, ink: string): [pickup: KindPaint, drop: KindPaint] => [{ line, fill: hollow, ink: line }, { line, fill, ink }];
const paints = (laundry: [KindPaint, KindPaint], store: [KindPaint, KindPaint], washHq: KindPaint): Record<PlannedKind, KindPaint> =>
  ({ laundry_pickup: laundry[0], laundry_return: laundry[1], retail_store_pickup: store[0], retail_dropoff: store[1], depot_unload: washHq });
export const KIND_PAINT: Record<ColorScheme, Record<PlannedKind, KindPaint>> = {
  light: paints(pair("#1B365D", "#FFFFFF", "#FFC61E", "#1B365D"), pair("#1F5FBF", "#FFFFFF", "#1F5FBF", "#FFFFFF"), { line: "#0B6B41", fill: "#0B6B41", ink: "#FFFFFF" }),
  dark: paints(pair("#FFC61E", "#070C18", "#FFC61E", "#070C18"), pair("#85B7EB", "#070C18", "#85B7EB", "#070C18"), { line: "#34D399", fill: "#34D399", ink: "#070C18" }),
};
export const useKindPaint = (): Record<PlannedKind, KindPaint> => KIND_PAINT[useTheme().scheme];

/** Older rows still say "redeliver" and "parcel". */
export const kindOf = (kind: StopKind): PlannedKind =>
  kind === "laundry_pickup" || kind === "laundry_return" || kind === "retail_store_pickup" || kind === "retail_dropoff"
    ? kind
    : kind === "redeliver" ? "laundry_return" : "retail_dropoff";

/** "3 bags", or null when nobody has said. */
export function stopLoad(stop: ManifestStop): string | null {
  const n = KINDS[kindOf(stop.kind)].round ? stop.bagCount : stop.parcelCount ?? 1;
  return n ? `${n} ${n === 1 ? "bag" : "bags"}` : null;
}

/** "Laundry pickup · 3 bags" */
export const stopTitle = (stop: ManifestStop): string => [KINDS[kindOf(stop.kind)].name, stopLoad(stop)].filter(Boolean).join(" · ");

/** The mark for a kind, with its place in the day on the corner. */
export function KindMark({ kind, n, size = 44 }: { kind: PlannedKind; n?: number; size?: number }) {
  const look = KINDS[kind], paint = useKindPaint()[kind], colors = useColors();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }} testID={`mark-${kind}`}>
      <View
        style={{
          width: size, height: size, borderRadius: look.round ? size / 2 : size / 4, borderWidth: 2, borderColor: paint.line,
          backgroundColor: look.drop ? paint.fill : "transparent", alignItems: "center", justifyContent: "center",
        }}
      >
        <Ionicons name={look.icon} size={size * 0.46} color={paint.ink} />
      </View>
      {n === undefined ? null : (
        <View style={{ position: "absolute", right: -5, bottom: -5, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 4, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" }}>
          <Text maxFontSizeMultiplier={1} style={{ fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.ink }}>{n}</Text>
        </View>
      )}
    </View>
  );
}
