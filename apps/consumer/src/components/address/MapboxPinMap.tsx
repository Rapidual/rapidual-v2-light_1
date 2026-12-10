import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import Mapbox, { Camera, MapView } from "@rnmapbox/maps";
import { MAP_STYLE_URL } from "@/theme/tokens";
import { env } from "@/lib/env";

if (typeof Mapbox.setAccessToken === "function") {
  Mapbox.setAccessToken(env.mapboxToken);
}

export function MapboxPinMap({
  latitude,
  longitude,
  locked,
  onMove,
}: {
  latitude: number;
  longitude: number;
  locked: boolean;
  onMove: (next: { lat: number; lng: number }) => void;
}) {
  const initial = useRef([longitude, latitude]);
  return (
    <View style={styles.fill} testID="pin-map" accessible={false} accessibilityElementsHidden>
      <MapView
        style={styles.fill}
        styleURL={MAP_STYLE_URL}
        scrollEnabled={!locked}
        zoomEnabled={!locked}
        rotateEnabled={false}
        pitchEnabled={false}
        scaleBarEnabled={false}
        onMapIdle={(state) => {
          const center = state.properties.center;
          const lng = center[0];
          const lat = center[1];
          if (typeof lng !== "number" || typeof lat !== "number") return;
          onMove({ lat, lng });
        }}
      >
        <Camera centerCoordinate={initial.current} zoomLevel={16} animationDuration={0} />
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
