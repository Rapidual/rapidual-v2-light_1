import { useMemo, useState, type ComponentType } from "react";
import { View } from "react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import Svg, { Circle, G, Path, Rect, Text as SvgText } from "react-native-svg";
import { env } from "@/lib/env";
import { hasCoords, makeProjector } from "@/staff/components/map/projection";
import { colors } from "@/staff/theme/tokens";
import type { BoardDriver } from "@/admin/data";

/** Each driver gets a color and their initials, so nobody has to tell two blues apart. */
export const TRACK_COLORS = ["#85B7EB", "#FFC61E", "#34D399", "#F9A8D4", "#C4B5FD", "#FDBA74"] as const;
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("") || "?";

export interface Track { id: string; color: string; initials: string; faded: boolean; at: { lat: number; lng: number } | null; stops: { id: string; lat: number; lng: number; open: boolean }[] }
export interface BoardMapProps { tracks: Track[] }

export function tracksOf(drivers: readonly BoardDriver[], picked: string | null): Track[] {
  return drivers.map((d, i) => ({
    id: d.id, color: TRACK_COLORS[i % TRACK_COLORS.length]!, initials: initials(d.name), faded: picked !== null && picked !== d.id, at: d.at,
    stops: d.stops.flatMap((s) => (hasCoords({ lat: s.lat, lng: s.lng }) ? [{ id: s.id, lat: s.lat!, lng: s.lng!, open: s.status === "pending" || s.status === "enroute" }] : [])),
  }));
}
/** The road ahead: from the driver through what's left. Done stops are dots with no line. */
export const pathOf = (t: Track) => [...(t.at ? [t.at] : []), ...t.stops.filter((s) => s.open)];

export function DrawnBoardMap({ tracks }: BoardMapProps) {
  const [size, setSize] = useState({ w: 360, h: 280 });
  const project = useMemo(() => makeProjector(tracks.flatMap((t) => [...t.stops, ...(t.at ? [t.at] : [])]), size.w, size.h, 30), [size, tracks]);
  return (
    <View className="flex-1" style={{ backgroundColor: colors.navy950 }} testID="drawn-board-map" onLayout={(e) => { const { width, height } = e.nativeEvent.layout; setSize({ w: Math.max(1, width), h: Math.max(1, height) }); }}>
      <Svg width={size.w} height={size.h}>
        <Rect width={size.w} height={size.h} fill={colors.navy950} />
        {[...tracks].sort((a, b) => Number(b.faded) - Number(a.faded)).map((t) => {
          const me = t.at ? project(t.at) : null;
          return (
            <G key={t.id} opacity={t.faded ? 0.25 : 1}>
              <Path d={pathOf(t).map((p, i) => { const q = project(p); return `${i === 0 ? "M" : "L"}${q.x},${q.y}`; }).join(" ")} stroke={t.color} strokeWidth={2.5} strokeDasharray="2 7" strokeLinecap="round" fill="none" />
              {t.stops.map((s) => { const p = project(s); return <Circle key={s.id} cx={p.x} cy={p.y} r={s.open ? 6 : 4} fill={s.open ? t.color : colors.navy950} stroke={t.color} strokeWidth={2} />; })}
              {me ? <G testID={`board-driver-${t.id}`}><Circle cx={me.x} cy={me.y} r={15} fill={t.color} stroke="#fff" strokeWidth={2.5} /><SvgText x={me.x} y={me.y + 4.5} fontSize={12} fontWeight="700" textAnchor="middle" fill={colors.navy950}>{t.initials}</SvgText></G> : null}
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

let Native: ComponentType<BoardMapProps> | null = null;
if (Constants.executionEnvironment !== ExecutionEnvironment.StoreClient && env.mapboxToken) {
  try {
    Native = require("./MapboxBoardMap").MapboxBoardMap as ComponentType<BoardMapProps>;
  } catch {
    Native = null;
  }
}
export function BoardMap(props: BoardMapProps) {
  const Map = Native ?? DrawnBoardMap;
  return <Map {...props} />;
}
