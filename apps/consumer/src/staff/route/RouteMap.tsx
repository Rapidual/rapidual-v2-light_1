import { useState, type ComponentType } from "react";
import { View } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import Svg, { Circle, G, Path, Rect, Text as SvgText } from "react-native-svg";
import { metersBetween } from "@rapidual/utils";
import { env } from "@/lib/env";
import { makeProjector, usableFix, hasCoords } from "@/staff/components/map/projection";
import { useColors } from "@/theme/tokens";
import { KINDS, kindOf, useKindPaint } from "@/staff/route/kinds";
import type { PlannedKind, RouteRow } from "@/staff/route/plan";
import type { WashHqPoint } from "@/staff/data/depot";

/** `n` is "3", or "2, 3" for two stops at one door. */
export interface RoutePin { id: string; kind: PlannedKind; n: string; lat: number; lng: number }
export interface RouteMapProps {
  pins: RoutePin[];
  driver: { lat: number; lng: number } | null;
  /** Space other things cover, so no pin hides under them. */
  coveredTop?: number;
  coveredBottom?: number;
}

const SAME_DOOR_M = 15;

/** What's left, numbered as the list numbers it. A stop with no coordinates keeps its number and has no pin. */
export function pinsOf(rows: readonly RouteRow[], washHq: WashHqPoint | null): RoutePin[] {
  const all = rows.flatMap((row, i): RoutePin[] => {
    if (row.type === "washhq") {
      // The stand-in address is good enough for times, not for a pin someone might drive to.
      return washHq && !washHq.placeholder ? [{ id: row.key, kind: "depot_unload", n: String(i + 1), lat: washHq.lat, lng: washHq.lng }] : [];
    }
    return hasCoords(row.stop) ? [{ id: row.stop.id, kind: kindOf(row.stop.kind), n: String(i + 1), lat: row.stop.lat, lng: row.stop.lng }] : [];
  });
  // A pickup and a drop at the same door are one place. Two pins there would hide each other.
  const out: RoutePin[] = [];
  for (const pin of all) {
    const same = out.findIndex((p) => metersBetween(p, pin) < SAME_DOOR_M);
    if (same < 0) out.push(pin);
    else out[same] = { ...out[same]!, n: `${out[same]!.n}, ${pin.n}` };
  }
  return out;
}

/** Drawn from the coordinates alone. For Expo Go, a browser, and a phone with no signal. */
export function DrawnRouteMap({ pins, driver, coveredTop = 0, coveredBottom = 0 }: RouteMapProps) {
  const colors = useColors(), paints = useKindPaint();
  const [size, setSize] = useState({ w: 360, h: 220 });
  const at = usableFix(driver) ? driver : null;
  const H = Math.max(80, size.h - coveredBottom - coveredTop);
  const within = makeProjector([...pins, ...(at ? [at] : [])], size.w, H, 28);
  const project = (p: { lat: number; lng: number }) => { const q = within(p); return { x: q.x, y: q.y + coveredTop }; };
  const line = [...(at ? [at] : []), ...pins].map((p, i) => { const q = project(p); return `${i === 0 ? "M" : "L"}${q.x},${q.y}`; }).join(" ");
  const me = at ? project(at) : null;
  return (
    <View className="flex-1" style={{ backgroundColor: colors.navy950 }} testID="drawn-route-map" onLayout={(e) => { const { width, height } = e.nativeEvent.layout; setSize({ w: Math.max(1, width), h: Math.max(1, height) }); }}>
      <Svg width={size.w} height={size.h}>
        <Rect width={size.w} height={size.h} fill={colors.navy950} />
        <Path d={line} stroke={colors.route} strokeWidth={3} strokeDasharray="2 8" strokeLinecap="round" fill="none" />
        {[...pins].reverse().map((pin) => {
          const p = project(pin);
          const look = KINDS[pin.kind];
          const { line: stroke, fill, ink } = paints[pin.kind], paint = { fill, stroke, strokeWidth: 2.5 };
          return (
            <G key={pin.id} testID={`route-pin-${pin.id}`}>
              {look.round ? <Circle cx={p.x} cy={p.y} r={14} {...paint} /> : <Rect x={p.x - 13} y={p.y - 13} width={26} height={26} rx={7} {...paint} />}
              <SvgText x={p.x} y={p.y + 4.5} fontSize={pin.n.length > 2 ? 10 : 13} fontWeight="700" textAnchor="middle" fill={ink}>{pin.n}</SvgText>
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
