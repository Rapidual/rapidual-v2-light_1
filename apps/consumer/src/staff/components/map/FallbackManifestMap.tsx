import { View } from "react-native";
import Svg, { Rect, Line, Path, Circle, G } from "react-native-svg";
import { Badge, Text } from "@rapidual/ui";
import { kindOf, useKindPaint } from "@/staff/route/kinds";
import { useColors } from "@/theme/tokens";
import { hasCoords, makeProjector, mapFramePoints, usableFix } from "./projection";
import type { ManifestMapProps } from "./types";

const W = 360;

export function FallbackManifestMap({ stops, driver, height = 220, fill = false }: ManifestMapProps) {
  const colors = useColors(), paints = useKindPaint();
  const located = stops.filter(hasCoords);
  const unlocated = stops.filter((s) => !hasCoords(s));
  const driverPin = usableFix(driver) ? driver : null;
  const H = height;
  const project = makeProjector(mapFramePoints(stops, driver), W, H);
  const d = located.map((s, i) => `${i === 0 ? "M" : "L"}${project(s).x},${project(s).y}`).join(" ");
  const dr = driverPin ? project(driverPin) : null;
  const activeIdx = located.findIndex((s) => s.status === "active");

  if (fill) {
    return (
      <View className="flex-1 items-center px-6 bg-bg" testID="map-unavailable">
        <Text variant="footnote" className="text-center" style={{ marginTop: "70%" }}>The map isn't available on this device.</Text>
      </View>
    );
  }

  return (
    <View className="rounded-2xl overflow-hidden border border-line" style={{ height: H }}>
      <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`}>
        <Rect x={0} y={0} width={W} height={H} fill={colors.navy800} />
        <G opacity={0.14} stroke={colors.navy500} strokeWidth={1}>
          {Array.from({ length: 7 }).map((_, i) => (
            <Line key={i} x1={(W / 6) * i} y1={0} x2={(W / 6) * i} y2={H} />
          ))}
        </G>
        <Path d={d} stroke={colors.route} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {located.map((s) => {
          const p = project(s);
          const c = paints[kindOf(s.kind)].line;
          const done = s.status === "done";
          return (
            <G key={s.id} testID={`pin-${s.id}`} opacity={done ? 0.5 : 1}>
              {s.status === "active" ? <Circle cx={p.x} cy={p.y} r={12} fill={c} opacity={0.2} /> : null}
              <Circle cx={p.x} cy={p.y} r={6} fill={c} stroke={done ? "none" : "#fff"} strokeWidth={done ? 0 : 1.5} />
            </G>
          );
        })}
        {dr ? (
          <G testID="driver-pin">
            <Circle cx={dr.x} cy={dr.y} r={9} fill={colors.navy900} stroke={colors.orange} strokeWidth={2} />
          </G>
        ) : null}
      </Svg>
      <View className="absolute top-3 left-3 flex-row gap-2">
        <Badge label="Laundry" tone="orange" />
        <Badge label="Parcel" tone="navy" />
      </View>
      <View testID="map-pins" accessibilityLabel={located.map((s) => s.id).join(" ")} />
      {unlocated.length > 0 ? (
        <View className="absolute top-12 right-3 left-24" testID="address-only-list">
          {unlocated.map((s) => (
            <Text key={s.id} testID={`address-only-${s.id}`} variant="caption">{s.address}</Text>
          ))}
        </View>
      ) : null}
      {activeIdx >= 0 ? (
        <View className="absolute bottom-3 left-3">
          <Badge label={`Next · stop ${located[activeIdx]!.seq}`} tone="orange" />
        </View>
      ) : null}
    </View>
  );
}
