import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import Mapbox, { Camera, CircleLayer, LineLayer, MapView, ShapeSource, SymbolLayer } from "@rnmapbox/maps";
import { startMapbox } from "@/lib/mapbox";
import { useDriveMapStyle } from "@/staff/theme/tokens";
import { useColors } from "@/theme/tokens";
import { fitSpan } from "@/staff/components/map/projection";
import { NEWPORT_BEACH } from "@/staff/components/map/types";
import { useKindPaint } from "@/staff/route/kinds";
import { DrawnRouteMap, type RouteMapProps } from "@/staff/route/RouteMap";

startMapbox(Mapbox);

const MAP_TIMEOUT_MS = 12_000;
const point = (p: { lat: number; lng: number }, properties: Record<string, string | number> = {}) =>
  ({ type: "Feature" as const, properties, geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] } });

export function MapboxRouteMap(props: RouteMapProps) {
  const colors = useColors(), paints = useKindPaint(), mapStyle = useDriveMapStyle();
  const { pins, driver, coveredTop = 0, coveredBottom = 0 } = props;
  const [failed, setFailed] = useState(false);
  const loaded = useRef(false);
  // A phone with no signal reports nothing at all, so silence counts as a failure too.
  useEffect(() => {
    const timer = setTimeout(() => { if (!loaded.current) setFailed(true); }, MAP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);
  const stops = useMemo(() => ({
    type: "FeatureCollection" as const,
    features: pins.map((p) => point(p, { n: p.n, size: p.n.length > 2 ? 10 : 13, ...paints[p.kind] })),
  }), [paints, pins]);
  const span = useMemo(() => fitSpan([...pins, ...(driver ? [driver] : [])]), [driver, pins]);
  const one = !span || (span.maxLat - span.minLat < 1e-3 && span.maxLng - span.minLng < 1e-3);
  const middle = span ? { lat: span.minLat, lng: span.minLng } : NEWPORT_BEACH;

  // The drawn one needs no signal.
  if (failed) return <DrawnRouteMap {...props} />;
  return (
    <View className="flex-1" style={{ backgroundColor: colors.bg }}>
      <MapView
        style={{ flex: 1 }}
        styleURL={mapStyle}
        scaleBarEnabled={false}
        logoPosition={{ bottom: coveredBottom + 8, left: 12 }}
        attributionPosition={{ bottom: coveredBottom + 8, right: 12 }}
        onDidFinishLoadingMap={() => { loaded.current = true; }}
        onMapLoadingError={() => { if (!loaded.current) setFailed(true); }}
      >
        {one || !span ? (
          <Camera centerCoordinate={[middle.lng, middle.lat]} zoomLevel={13} padding={{ paddingTop: coveredTop, paddingLeft: 0, paddingRight: 0, paddingBottom: coveredBottom }} animationMode="easeTo" animationDuration={500} />
        ) : (
          <Camera
            bounds={{ ne: [span.maxLng, span.maxLat], sw: [span.minLng, span.minLat] }}
            padding={{ paddingTop: coveredTop + 28, paddingLeft: 36, paddingRight: 36, paddingBottom: coveredBottom + 28 }}
            animationMode="easeTo"
            animationDuration={500}
          />
        )}
        <ShapeSource id="r-line" shape={{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [...(driver ? [driver] : []), ...pins].map((p) => [p.lng, p.lat]) } }}>
          <LineLayer id="r-line-layer" style={{ lineColor: colors.route, lineWidth: 3, lineDasharray: [0.5, 2], lineCap: "round" }} />
        </ShapeSource>
        <ShapeSource id="r-stops" shape={stops}>
          <CircleLayer id="r-stops-dot" style={{ circleRadius: 14, circleColor: ["get", "fill"], circleStrokeColor: ["get", "line"], circleStrokeWidth: 2.5 }} />
          <SymbolLayer id="r-stops-n" style={{ textField: ["get", "n"], textSize: ["get", "size"], textFont: ["DIN Pro Bold", "Arial Unicode MS Bold"], textColor: ["get", "ink"], textAllowOverlap: true, textIgnorePlacement: true }} />
        </ShapeSource>
        {driver ? (
          <ShapeSource id="r-driver" shape={{ type: "FeatureCollection", features: [point(driver)] }}>
            <CircleLayer id="r-driver-halo" style={{ circleRadius: 20, circleColor: colors.primary, circleOpacity: 0.22 }} />
            <CircleLayer id="r-driver-dot" style={{ circleRadius: 8, circleColor: colors.primary, circleStrokeColor: "#FFFFFF", circleStrokeWidth: 3 }} />
          </ShapeSource>
        ) : null}
      </MapView>
    </View>
  );
}
