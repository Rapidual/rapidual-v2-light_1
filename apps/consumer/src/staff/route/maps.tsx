import { Linking, Platform, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { Button, useLargeText } from "@rapidual/ui";
import { hasCoords } from "@/staff/components/map/projection";

export type MapsApp = "apple" | "google";
export interface Place { lat: number | null; lng: number | null; address: string; coordSource?: string | null }

const NAME: Record<MapsApp, string> = { apple: "Apple Maps", google: "Google Maps" };
/** Android has no Apple Maps. */
export const appsFor = (os: string): MapsApp[] => (os === "android" ? ["google"] : ["apple", "google"]);

/** The one they used last. "Start and get directions" opens it. */
export const useMapsApp = create<{ app: MapsApp }>()(persist(() => ({ app: appsFor(Platform.OS)[0]! }), { name: "rapidual.maps-app", storage: createJSONStorage(() => AsyncStorage) }));

/** Both are https links, so they open the app when it's there and a web page when it isn't. */
export function directionsUrl(place: Place, app: MapsApp): string {
  const to = hasCoords(place) ? `${place.lat},${place.lng}` : encodeURIComponent(place.address);
  return app === "apple"
    ? `https://maps.apple.com/?daddr=${to}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${to}&travelmode=driving`;
}

export function openDirections(place: Place, app: MapsApp = useMapsApp.getState().app): void {
  if (useMapsApp.getState().app !== app) useMapsApp.setState({ app });
  void Linking.openURL(directionsUrl(place, app)).catch(() => undefined);
}

/** Straight into driving directions, in whichever app they like. */
export function MapsButtons({ place, onOpen, className = "" }: { place: Place; onOpen?: () => void; className?: string }) {
  const large = useLargeText();
  const apps = appsFor(Platform.OS);
  return (
    <View className={`${large ? "" : "flex-row"} ${className}`} style={{ gap: 10 }}>
      {apps.map((app) => (
        <Button
          key={app}
          title={NAME[app]}
          testID={`maps-${app}`}
          variant="secondary"
          size="md"
          className={large ? "" : "flex-1"}
          accessibilityLabel={`Directions in ${NAME[app]}`}
          onPress={() => { openDirections(place, app); onOpen?.(); }}
        />
      ))}
    </View>
  );
}
