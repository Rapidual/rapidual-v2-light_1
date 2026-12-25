import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import Mapbox, { Camera, MapView } from "@rnmapbox/maps";
import { useThemeColors } from "@rapidual/ui";
import { useMapStyle } from "@/theme/tokens";
import { env } from "@/lib/env";

if (typeof Mapbox.setAccessToken === "function") {
  void Promise.resolve(Mapbox.setAccessToken(env.mapboxToken)).catch(() => undefined);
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
  const mapStyle = useMapStyle();
  const colors = useThemeColors();
  const camera = useRef<Camera>(null);

  useEffect(() => {
    camera.current?.setCamera({
      centerCoordinate: [longitude, latitude],
      zoomLevel: 16,
      animationDuration: 0,
    });
  }, [latitude, longitude]);

  return (
    <View style={styles.fill} testID="pin-map" accessible={false} accessibilityElementsHidden>
      <MapView
        style={styles.fill}
        styleURL={mapStyle}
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
          if (Math.abs(lat - latitude) < 1e-6 && Math.abs(lng - longitude) < 1e-6) return;
          onMove({ lat, lng });
        }}
      >
        <Camera
          ref={camera}
          centerCoordinate={[longitude, latitude]}
          zoomLevel={16}
          animationDuration={0}
        />
      </MapView>
      <View pointerEvents="none" testID="pin-marker" style={styles.pinWrap}>
        <View style={[styles.pinHead, { backgroundColor: colors.primary, borderColor: colors.surface }]} />
        <View style={[styles.pinDot, { backgroundColor: colors.accent }]} />
        <View style={[styles.pinStem, { backgroundColor: colors.primary }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pinWrap: {
    position: "absolute",
    left: "50%",
    top: "50%",
    width: 28,
    height: 36,
    marginLeft: -14,
    marginTop: -36,
    alignItems: "center",
  },
  pinHead: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
  },
  pinDot: {
    position: "absolute",
    top: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  pinStem: {
    width: 2,
    height: 10,
  },
});
