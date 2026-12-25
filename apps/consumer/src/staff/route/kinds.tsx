import type { ComponentProps } from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Text } from "@rapidual/ui";
import type { ManifestStop, StopKind } from "@rapidual/shared";
import { colors } from "@/staff/theme/tokens";
import type { PlannedKind } from "@/staff/route/plan";

type Icon = ComponentProps<typeof Ionicons>["name"];

/**
 * Five kinds of stop, told apart three ways so no one has to rely on color:
 * the picture, the shape (round for laundry, square for a store order), and the
 * fill (an outline is something to pick up, a solid mark is something to drop).
 */
export interface KindLook { name: string; icon: Icon; round: boolean; drop: boolean; color: string }
const RETAIL = "#85B7EB";
export const KINDS: Record<PlannedKind, KindLook> = {
  laundry_pickup: { name: "Laundry pickup", icon: "basket", round: true, drop: false, color: colors.accent },
  laundry_return: { name: "Laundry return", icon: "home", round: true, drop: true, color: colors.accent },
  retail_store_pickup: { name: "Store pickup", icon: "storefront", round: false, drop: false, color: RETAIL },
  retail_dropoff: { name: "Customer drop", icon: "bag-handle", round: false, drop: true, color: RETAIL },
  depot_unload: { name: "Drop at WashHQ", icon: "water", round: true, drop: true, color: colors.success },
};

/** Older rows still say "redeliver" and "parcel". */
export const kindOf = (kind: StopKind): PlannedKind =>
  kind === "laundry_pickup" || kind === "laundry_return" || kind === "retail_store_pickup" || kind === "retail_dropoff"
    ? kind
    : kind === "redeliver" ? "laundry_return" : "retail_dropoff";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Laundry pickup · 3 bags" */
export function stopTitle(stop: ManifestStop): string {
  const look = KINDS[kindOf(stop.kind)];
  if (stop.kind === "retail_store_pickup") return `${look.name}${stop.partner ? ` · ${stop.partner}` : ""} · ${count(stop.parcelCount ?? 1, "bag")}`;
  const bags = look.round ? stop.bagCount : stop.parcelCount ?? 1;
  return bags ? `${look.name} · ${count(bags, "bag")}` : look.name;
}

/** The mark for a kind, with its place in the day on the corner. */
export function KindMark({ kind, n, size = 44 }: { kind: PlannedKind; n?: number; size?: number }) {
  const look = KINDS[kind];
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }} testID={`mark-${kind}`}>
      <View
        style={{
          width: size, height: size, borderRadius: look.round ? size / 2 : size / 4, borderWidth: 2, borderColor: look.color,
          backgroundColor: look.drop ? look.color : "transparent", alignItems: "center", justifyContent: "center",
        }}
      >
        <Ionicons name={look.icon} size={size * 0.46} color={look.drop ? colors.navy950 : look.color} />
      </View>
      {n === undefined ? null : (
        <View style={{ position: "absolute", right: -5, bottom: -5, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 4, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" }}>
          <Text maxFontSizeMultiplier={1} style={{ fontSize: 11, lineHeight: 14, fontWeight: "700", color: colors.ink }}>{n}</Text>
        </View>
      )}
    </View>
  );
}
