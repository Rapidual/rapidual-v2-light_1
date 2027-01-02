import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import Mapbox, { MapView, Camera, ShapeSource, LineLayer, CircleLayer } from "@rnmapbox/maps";
import { Button, Text } from "@rapidual/ui";
import { startMapbox } from "@/lib/mapbox";
import { useDriveMapStyle } from "@/staff/theme/tokens";
import { kindOf, useKindPaint } from "@/staff/route/kinds";
import { useColors } from "@/theme/tokens";
import { hasCoords } from "./projection";
import { NEWPORT_BEACH, type ManifestMapProps } from "./types";

startMapbox(Mapbox);

const MAP_TIMEOUT_MS = 12_000;

export function MapboxManifestMap({ stops, driver, height = 220, fill = false, coveredBottom = 0 }: ManifestMapProps) {
  const colors = useColors(), paints = useKindPaint(), mapStyle = useDriveMapStyle();
  const [failed, setFailed] = useState(false);
  // One missing tile is not a failed map.
  const loaded = useRef(false);
  const [attempt, setAttempt] = useState(0);
  // A phone with no signal reports nothing at all, so silence counts as a failure too.
  useEffect(() => {
    const timer = setTimeout(() => { if (!loaded.current) setFailed(true); }, MAP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [attempt]);
  const retry = () => { setFailed(false); setAttempt((n) => n + 1); };
  const located = stops.filter(hasCoords);
  const unlocated = stops.filter((s) => !hasCoords(s));
  const line = {
    type: "FeatureCollection" as const,
    features: located.length === 0 ? [] : [
      { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: located.map((s) => [s.lng, s.lat]) } },
    ],
  };
  const stopFeatures = {
    type: "FeatureCollection" as const,
    features: located.map((s) => ({
      type: "Feature" as const,
      properties: { color: s.status === "done" ? "#8C99AE" : paints[kindOf(s.kind)].line, opacity: 1 },
      geometry: { type: "Point" as const, coordinates: [s.lng, s.lat] },
    })),
  };
  const focus = driver ?? located.find((s) => s.status === "active") ?? located[0] ?? NEWPORT_BEACH;
  const driverPoint = driver ? {
    type: "FeatureCollection" as const,
    features: [{ type: "Feature" as const, properties: {}, geometry: { type: "Point" as const, coordinates: [driver.lng, driver.lat] } }],
  } : null;

  return (
    <View className={fill ? "flex-1" : "rounded-2xl overflow-hidden border border-line"} style={[{ backgroundColor: colors.bg }, fill ? null : { height }]}>
      <MapView
        key={attempt}
        style={{ flex: 1 }}
        styleURL={mapStyle}
        scaleBarEnabled={false}
        logoPosition={{ bottom: coveredBottom + 8, left: 12 }}
        attributionPosition={{ bottom: coveredBottom + 8, right: 12 }}
        onDidFinishLoadingMap={() => { loaded.current = true; setFailed(false); }}
        onMapLoadingError={() => { if (!loaded.current) setFailed(true); }}
      >
        <Camera
          centerCoordinate={[focus.lng, focus.lat]}
          zoomLevel={fill ? 13 : 12.5}
          padding={{ paddingTop: 0, paddingLeft: 0, paddingRight: 0, paddingBottom: coveredBottom }}
          animationMode="easeTo"
          animationDuration={600}
        />
        <ShapeSource id="m-line" shape={line}>
          <LineLayer id="m-line-layer" style={{ lineColor: colors.route, lineWidth: 3, lineCap: "round", lineJoin: "round" }} />
        </ShapeSource>
        <ShapeSource id="m-stops" shape={stopFeatures}>
          <CircleLayer id="m-stops-layer" style={{ circleRadius: 6, circleColor: ["get", "color"], circleOpacity: ["get", "opacity"], circleStrokeColor: "#FFFFFF", circleStrokeWidth: 1.5 }} />
        </ShapeSource>
        {driverPoint ? (
          <ShapeSource id="m-driver" shape={driverPoint}>
            <CircleLayer id="m-driver-halo" style={{ circleRadius: 22, circleColor: colors.primary, circleOpacity: 0.22 }} />
            <CircleLayer id="m-driver-dot" style={{ circleRadius: 9, circleColor: colors.primary, circleStrokeColor: "#FFFFFF", circleStrokeWidth: 3 }} />
          </ShapeSource>
        ) : null}
      </MapView>
      {failed ? (
        <View className="absolute left-0 right-0 items-center px-6" style={{ top: fill ? "28%" : "20%" }} testID="map-failed">
          <Text variant="subhead" className="text-center">The map didn't load.</Text>
          <Button title="Try again" variant="ghost" size="md" onPress={retry} testID="map-retry" />
        </View>
      ) : null}
      <View testID="map-pins" accessibilityLabel={located.map((s) => s.id).join(" ")} />
      {unlocated.length > 0 ? (
        <View className="absolute top-12 right-3 left-24" testID="address-only-list">
          {unlocated.map((s) => (
            <Text key={s.id} testID={`address-only-${s.id}`} variant="caption">{s.address}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}
