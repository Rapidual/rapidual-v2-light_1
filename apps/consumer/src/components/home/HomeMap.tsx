import { useEffect, useState } from "react";
import { View } from "react-native";
import Mapbox, { Camera, MapView } from "@rnmapbox/maps";
import { space, useTheme } from "@rapidual/ui";
import { env } from "@/lib/env";
import { useMapStyle } from "@/theme/tokens";

/** Newport Beach, CA. Until there's a pickup address. */
const NEWPORT = { lat: 33.6189, lng: -117.9298 };
/** Long enough for Home's first frames, short enough that nobody scrolls to an empty box. */
const SETTLE_MS = 350;
const MAP_HEIGHT = space[14] + space[14] + space[2];

/**
 * A small map around the pickup address. It never asks where the phone is.
 * The space is there from the start, and the map itself waits until Home has drawn and settled.
 */
export function HomeMap({ center }: { center: { lat: number; lng: number } | null }) {
  const mapStyle = useMapStyle();
  const { colors } = useTheme();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);

  const usable = Boolean(env.mapboxToken) && typeof MapView === "function" && typeof Camera === "function";
  if (!ready || !usable) return <View style={{ height: MAP_HEIGHT, backgroundColor: colors.surface2 }} />;
  if (typeof Mapbox?.setAccessToken === "function") void Promise.resolve(Mapbox.setAccessToken(env.mapboxToken)).catch(() => undefined);
  const at = center ?? NEWPORT;
  return (
    <View style={{ height: MAP_HEIGHT, backgroundColor: colors.surface2 }} accessibilityElementsHidden>
      <MapView
        style={{ flex: 1 }}
        styleURL={mapStyle}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        scaleBarEnabled={false}
        logoPosition={{ bottom: 6, left: 8 }}
        attributionPosition={{ bottom: 6, right: 8 }}
      >
        <Camera centerCoordinate={[at.lng, at.lat]} zoomLevel={center ? 13 : 12} animationDuration={0} />
      </MapView>
    </View>
  );
}
