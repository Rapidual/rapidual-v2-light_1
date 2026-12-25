import { useEffect, useState } from "react";
import { View } from "react-native";
import * as Location from "expo-location";
import Mapbox, { Camera, MapView } from "@rnmapbox/maps";
import { space } from "@rapidual/ui";
import { env } from "@/lib/env";
import { useMapStyle } from "@/theme/tokens";

/** Newport Beach, CA. Used until a one-time location read succeeds. Not stored or sent. */
const NEWPORT = { lat: 33.6189, lng: -117.9298 };
const MAP_HEIGHT = space[14] + space[14] + space[2];

/**
 * Compact Mapbox map. Centers on the device when permission is already granted
 * or still undetermined (one prompt). Denied, missing, or failed reads stay on Newport Beach.
 */
export function HomeMap() {
  const mapStyle = useMapStyle();
  const [center, setCenter] = useState(NEWPORT);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        if (typeof Location.getForegroundPermissionsAsync !== "function") return;
        let perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted && perm.status === "undetermined" && typeof Location.requestForegroundPermissionsAsync === "function") {
          perm = await Location.requestForegroundPermissionsAsync();
        }
        if (!perm.granted || !live || typeof Location.getCurrentPositionAsync !== "function") return;
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!live) return;
        setCenter({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      } catch {
        // Keep Newport Beach.
      }
    })();
    return () => { live = false; };
  }, []);

  if (env.mapboxToken && typeof Mapbox?.setAccessToken === "function") {
    void Promise.resolve(Mapbox.setAccessToken(env.mapboxToken)).catch(() => undefined);
  }
  if (!env.mapboxToken || typeof MapView !== "function" || typeof Camera !== "function") {
    return <View style={{ height: MAP_HEIGHT }} />;
  }

  return (
    <View style={{ height: MAP_HEIGHT }} accessibilityElementsHidden>
      <MapView
        style={{ flex: 1 }}
        styleURL={mapStyle}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        scaleBarEnabled={false}
        logoEnabled={false}
        attributionEnabled={false}
      >
        <Camera centerCoordinate={[center.lng, center.lat]} zoomLevel={12} animationDuration={0} />
      </MapView>
    </View>
  );
}
