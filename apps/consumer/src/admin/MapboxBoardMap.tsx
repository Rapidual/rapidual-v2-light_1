import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import Mapbox, { Camera, CircleLayer, LineLayer, MapView, ShapeSource, SymbolLayer } from "@rnmapbox/maps";
import { env } from "@/lib/env";
import { fitSpan } from "@/staff/components/map/projection";
import { NEWPORT_BEACH } from "@/staff/components/map/types";
import { colors, MAP_STYLE_URL } from "@/staff/theme/tokens";
import { DrawnBoardMap, pathOf, type BoardMapProps } from "@/admin/BoardMap";

void Promise.resolve(Mapbox.setAccessToken(env.mapboxToken)).catch(() => undefined);
const MAP_TIMEOUT_MS = 12_000;
const at = (p: { lat: number; lng: number }): [number, number] => [p.lng, p.lat];

export function MapboxBoardMap({ tracks }: BoardMapProps) {
  const [failed, setFailed] = useState(false);
  const loaded = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => { if (!loaded.current) setFailed(true); }, MAP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);
  const shapes = useMemo(() => {
    const point = (p: { lat: number; lng: number }, properties: Record<string, string | number>) => ({ type: "Feature" as const, properties, geometry: { type: "Point" as const, coordinates: at(p) } });
    const opacity = (faded: boolean) => (faded ? 0.25 : 1);
    return {
      lines: { type: "FeatureCollection" as const, features: tracks.filter((t) => pathOf(t).length > 1).map((t) => ({ type: "Feature" as const, properties: { color: t.color, opacity: opacity(t.faded) }, geometry: { type: "LineString" as const, coordinates: pathOf(t).map(at) } })) },
      stops: { type: "FeatureCollection" as const, features: tracks.flatMap((t) => t.stops.map((s) => point(s, { color: t.color, fill: s.open ? t.color : colors.navy950, size: s.open ? 6 : 4, opacity: opacity(t.faded) }))) },
      drivers: { type: "FeatureCollection" as const, features: tracks.flatMap((t) => (t.at ? [point(t.at, { color: t.color, n: t.initials, opacity: opacity(t.faded) })] : [])) },
    };
  }, [tracks]);
  // Framed once per set of drivers and stops. A driver moving mustn't pull the map away from whoever is looking.
  const key = tracks.map((t) => `${t.id}:${t.stops.length}:${t.faded}`).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const span = useMemo(() => fitSpan(tracks.filter((t) => !t.faded).flatMap((t) => [...t.stops, ...(t.at ? [t.at] : [])])), [key]);

  if (failed) return <DrawnBoardMap tracks={tracks} />;
  const one = !span || (span.maxLat - span.minLat < 1e-3 && span.maxLng - span.minLng < 1e-3);
  return (
    <View className="flex-1" style={{ backgroundColor: colors.bg }}>
      <MapView style={{ flex: 1 }} styleURL={MAP_STYLE_URL} scaleBarEnabled={false} onDidFinishLoadingMap={() => { loaded.current = true; }} onMapLoadingError={() => { if (!loaded.current) setFailed(true); }}>
        {one || !span ? <Camera centerCoordinate={at(span ? { lat: span.minLat, lng: span.minLng } : NEWPORT_BEACH)} zoomLevel={12} animationDuration={500} />
          : <Camera bounds={{ ne: [span.maxLng, span.maxLat], sw: [span.minLng, span.minLat] }} padding={{ paddingTop: 36, paddingBottom: 36, paddingLeft: 36, paddingRight: 36 }} animationMode="easeTo" animationDuration={500} />}
        <ShapeSource id="b-lines" shape={shapes.lines}><LineLayer id="b-lines-layer" style={{ lineColor: ["get", "color"], lineOpacity: ["get", "opacity"], lineWidth: 2.5, lineDasharray: [0.5, 2], lineCap: "round" }} /></ShapeSource>
        <ShapeSource id="b-stops" shape={shapes.stops}><CircleLayer id="b-stops-layer" style={{ circleRadius: ["get", "size"], circleColor: ["get", "fill"], circleOpacity: ["get", "opacity"], circleStrokeOpacity: ["get", "opacity"], circleStrokeColor: ["get", "color"], circleStrokeWidth: 2 }} /></ShapeSource>
        <ShapeSource id="b-drivers" shape={shapes.drivers}>
          <CircleLayer id="b-drivers-layer" style={{ circleRadius: 15, circleColor: ["get", "color"], circleOpacity: ["get", "opacity"], circleStrokeOpacity: ["get", "opacity"], circleStrokeColor: "#FFFFFF", circleStrokeWidth: 2.5 }} />
          <SymbolLayer id="b-drivers-n" style={{ textField: ["get", "n"], textSize: 12, textFont: ["DIN Pro Bold", "Arial Unicode MS Bold"], textColor: colors.navy950, textOpacity: ["get", "opacity"], textAllowOverlap: true, textIgnorePlacement: true }} />
        </ShapeSource>
      </MapView>
    </View>
  );
}
