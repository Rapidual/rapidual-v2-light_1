import { useState, type ComponentType } from "react";
import { View } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import Svg, { Circle, G, Path, Rect, Text as SvgText } from "react-native-svg";
import { env } from "@/lib/env";
import { makeProjector, usableFix, hasCoords } from "@/staff/components/map/projection";
import { colors } from "@/staff/theme/tokens";
import { KINDS, kindOf } from "@/staff/route/kinds";
import type { PlannedKind, RouteRow } from "@/staff/route/plan";
import type { WashHqPoint } from "@/staff/data/depot";

export interface RoutePin { id: string; kind: PlannedKind; n: number; lat: number; lng: number }
export interface RouteMapProps {
  pins: RoutePin[];
  driver: { lat: number; lng: number } | null;
  /** Space a panel covers at the bottom, so no pin hides under it. */
  coveredBottom?: number;
}

/** What's left, numbered as the list numbers it. A stop with no coordinates keeps its number and has no pin. */
export function pinsOf(rows: readonly RouteRow[], washHq: WashHqPoint | null): RoutePin[] {
  return rows.flatMap((row, i): RoutePin[] => {
    if (row.type === "washhq") {
      // The stand-in address is good enough for times, not for a pin someone might drive to.
      return washHq && !washHq.placeholder ? [{ id: row.key, kind: "depot_unload", n: i + 1, lat: washHq.lat, lng: washHq.lng }] : [];
    }
    return hasCoords(row.stop) ? [{ id: row.stop.id, kind: kindOf(row.stop.kind), n: i + 1, lat: row.stop.lat, lng: row.stop.lng }] : [];
  });
}

/** Drawn from the coordinates alone. For Expo Go, a browser, and a phone with no signal. */
export function DrawnRouteMap({ pins, driver, coveredBottom = 0 }: RouteMapProps) {
  const [size, setSize] = useState({ w: 360, h: 220 });
  const at = usableFix(driver) ? driver : null;
  const H = Math.max(120, size.h - coveredBottom);
  const project = makeProjector([...pins, ...(at ? [at] : [])], size.w, H, 34);
  const line = [...(at ? [at] : []), ...pins].map((p, i) => { const q = project(p); return `${i === 0 ? "M" : "L"}${q.x},${q.y}`; }).join(" ");
  const me = at ? project(at) : null;
  return (
    <View className="flex-1" style={{ backgroundColor: colors.navy950 }} testID="drawn-route-map" onLayout={(e) => { const { width, height } = e.nativeEvent.layout; setSize({ w: Math.max(1, width), h: Math.max(1, height) }); }}>
      <Svg width={size.w} height={size.h}>
        <Rect width={size.w} height={size.h} fill={colors.navy950} />
        <Path d={line} stroke={colors.navy400} strokeWidth={3} strokeDasharray="2 8" strokeLinecap="round" fill="none" />
        {[...pins].reverse().map((pin) => {
          const p = project(pin);
          const look = KINDS[pin.kind];
          const paint = { fill: look.drop ? look.color : colors.navy950, stroke: look.color, strokeWidth: 2.5 };
          return (
            <G key={pin.id} testID={`route-pin-${pin.id}`}>
              {look.round ? <Circle cx={p.x} cy={p.y} r={14} {...paint} /> : <Rect x={p.x - 13} y={p.y - 13} width={26} height={26} rx={7} {...paint} />}
              <SvgText x={p.x} y={p.y + 4.5} fontSize={13} fontWeight="700" textAnchor="middle" fill={look.drop ? colors.navy950 : look.color}>{pin.n}</SvgText>
            </G>
          );
        })}
        {me ? (
          <G testID="route-driver">
            <Circle cx={me.x} cy={me.y} r={18} fill={colors.primary} opacity={0.22} />
            <Circle cx={me.x} cy={me.y} r={8} fill={colors.primary} stroke="#fff" strokeWidth={3} />
          </G>
        ) : null}
      </Svg>
    </View>
  );
}

let Native: ComponentType<RouteMapProps> | null = null;
// Without a token Mapbox draws an empty box.
if (Constants.executionEnvironment !== ExecutionEnvironment.StoreClient && env.mapboxToken) {
  try {
    Native = require("./MapboxRouteMap").MapboxRouteMap as ComponentType<RouteMapProps>;
  } catch {
    Native = null;
  }
}

/** Every stop that's left, in order. The dashes show the order, not the streets. */
export function RouteMap(props: RouteMapProps) {
  const Map = Native ?? DrawnRouteMap;
  return <Map {...props} />;
}
