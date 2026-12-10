import { useMemo, type ComponentType } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { nudgePin } from "@rapidual/utils";
import { useThemeColors } from "@rapidual/ui";

type NativeProps = {
  latitude: number;
  longitude: number;
  locked: boolean;
  onMove: (next: { lat: number; lng: number }) => void;
};

function loadNative(): ComponentType<NativeProps> | null {
  try {
    const maps = require("@rnmapbox/maps") as { MapView?: unknown };
    if (typeof maps.MapView !== "function") return null;
    const mod = require("./MapboxPinMap") as { MapboxPinMap?: ComponentType<NativeProps> };
    return typeof mod.MapboxPinMap === "function" ? mod.MapboxPinMap : null;
  } catch {
    return null;
  }
}

const NUDGE_METERS = 10;

const NUDGES = [
  { id: "up", direction: "north", label: "Move pin up 10 meters", glyph: "↑" },
  { id: "down", direction: "south", label: "Move pin down 10 meters", glyph: "↓" },
  { id: "left", direction: "west", label: "Move pin left 10 meters", glyph: "←" },
  { id: "right", direction: "east", label: "Move pin right 10 meters", glyph: "→" },
] as const;

export function PinMap({
  latitude,
  longitude,
  locked,
  onMove,
}: NativeProps) {
  const colors = useThemeColors();
  const Native = useMemo(() => loadNative(), []);
  return (
    <View style={styles.wrap} accessibilityLabel="Pickup map">
      {Native ? (
        <Native latitude={latitude} longitude={longitude} locked={locked} onMove={onMove} />
      ) : (
        <View testID="pin-map" style={[styles.fallback, { backgroundColor: colors.surface2 }]}>
          <Text style={{ color: colors.ink2, textAlign: "center" }}>
            Move the pin onto your door with the arrows.
          </Text>
        </View>
      )}
      <View style={styles.nudge} accessibilityRole="toolbar">
        {NUDGES.map(({ id, direction, label, glyph }) => (
          <Pressable
            key={id}
            testID={`pin-nudge-${id}`}
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={locked}
            onPress={() => onMove(nudgePin({ lat: latitude, lng: longitude }, direction, NUDGE_METERS))}
            style={[styles.nudgeButton, { backgroundColor: colors.surface, borderColor: colors.line, opacity: locked ? 0.4 : 1 }]}
          >
            <Text style={{ color: colors.primary, fontWeight: "700" }}>{glyph}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  fallback: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  nudge: {
    position: "absolute",
    right: 12,
    bottom: 12,
    flexDirection: "row",
    gap: 8,
  },
  nudgeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
