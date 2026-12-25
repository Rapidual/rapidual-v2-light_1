import { useMemo } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import Mapbox, { Camera, CircleLayer, MapView, MarkerView, ShapeSource } from "@rnmapbox/maps";
import { env } from "@/lib/env";
import { useColors, useMapStyle } from "@/theme/tokens";
import type { TrackMapProps } from "./trackTypes";
import { useGlide } from "./useGlide";

void Promise.resolve(Mapbox.setAccessToken(env.mapboxToken)).catch(() => undefined);

const PADDING = { paddingTop: 44, paddingBottom: 44, paddingLeft: 48, paddingRight: 48 };
/** Closer than this, both are on one doorstep. */
const SAME = 6e-4;

/** The driver and the door, both always in view. The camera follows the newest position, and the dot glides to it. */
export function MapboxTrackMap({ driver, destination, stale = false, height = 220 }: TrackMapProps) {
  const mapStyle = useMapStyle();
  const colors = useColors();
  const at = useGlide(driver, stale);
  const shape = useMemo(() => (at ? { type: "Feature" as const, properties: {}, geometry: { type: "Point" as const, coordinates: [at.lng, at.lat] } } : null), [at]);
  const near = driver && (Math.abs(driver.lat - destination.lat) > SAME || Math.abs(driver.lng - destination.lng) > SAME) ? driver : null;

  return (
    <View className="rounded-2xl overflow-hidden border border-navy-600/60" style={{ height }}>
      <MapView style={{ flex: 1 }} styleURL={mapStyle} scaleBarEnabled={false} logoPosition={{ bottom: 6, left: 8 }} attributionPosition={{ bottom: 6, right: 8 }}>
        {near ? (
          <Camera
            bounds={{ ne: [Math.max(near.lng, destination.lng), Math.max(near.lat, destination.lat)], sw: [Math.min(near.lng, destination.lng), Math.min(near.lat, destination.lat)] }}
            padding={PADDING}
            maxZoomLevel={15.5}
            animationMode="easeTo"
            animationDuration={900}
          />
        ) : <Camera centerCoordinate={[destination.lng, destination.lat]} zoomLevel={14.5} animationMode="easeTo" animationDuration={900} />}

        <MarkerView coordinate={[destination.lng, destination.lat]} allowOverlap>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.ink, borderWidth: 2, borderColor: colors.surface, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="home" size={15} color={colors.surface} />
          </View>
        </MarkerView>

        {shape ? (
          <ShapeSource id="driver" shape={shape}>
            <CircleLayer id="driver-halo" style={{ circleRadius: 20, circleColor: colors.primary, circleOpacity: stale ? 0 : 0.2 }} />
            <CircleLayer id="driver-dot" style={{ circleRadius: 9, circleColor: stale ? colors.ink3 : colors.primary, circleStrokeColor: colors.surface, circleStrokeWidth: 3 }} />
          </ShapeSource>
        ) : null}
      </MapView>
    </View>
  );
}
