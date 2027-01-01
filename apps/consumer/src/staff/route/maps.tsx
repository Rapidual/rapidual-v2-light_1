import { Platform, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { Button, Text, useLargeText } from "@rapidual/ui";
import { reach } from "@/lib/reach";
import { hasCoords } from "@/staff/components/map/projection";

export type MapsApp = "apple" | "google" | "waze";
export interface Place { lat: number | null; lng: number | null; address: string; coordSource?: string | null }

const NAME: Record<MapsApp, string> = { apple: "Apple Maps", google: "Google Maps", waze: "Waze" };
/** Three across have to fit the smallest phone. VoiceOver still says the whole name. */
const SHORT: Record<MapsApp, string> = { apple: "Apple", google: "Google", waze: "Waze" };
/** Android has no Apple Maps. */
export const appsFor = (os: string): MapsApp[] => (os === "android" ? ["google", "waze"] : ["apple", "google", "waze"]);

/** The one they used last. "Start and get directions" opens it. */
export const useMapsApp = create<{ app: MapsApp }>()(persist(() => ({ app: appsFor(Platform.OS)[0]! }), { name: "rapidual.maps-app", storage: createJSONStorage(() => AsyncStorage) }));

/** All of them are https links, so they open the app when it's there and a web page when it isn't. */
export function directionsUrl(place: Place, app: MapsApp): string {
  if (app === "waze") return `https://waze.com/ul?${hasCoords(place) ? `ll=${place.lat},${place.lng}` : `q=${encodeURIComponent(place.address)}`}&navigate=yes`;
  const to = hasCoords(place) ? `${place.lat},${place.lng}` : encodeURIComponent(place.address);
  return app === "apple"
    ? `https://maps.apple.com/?daddr=${to}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${to}&travelmode=driving`;
}

export function openDirections(place: Place, app: MapsApp = useMapsApp.getState().app): void {
  if (useMapsApp.getState().app !== app) useMapsApp.setState({ app });
  reach(directionsUrl(place, app), `${NAME[app]} didn't open`, `Go to ${place.address}.`);
}

/** Straight into driving directions, in whichever app they like. */
export function MapsButtons({ place, onOpen, className = "" }: { place: Place; onOpen?: () => void; className?: string }) {
  const large = useLargeText();
  const apps = appsFor(Platform.OS);
  return (
    <View>
    {large ? null : <Text variant="footnote" className={`mb-1.5 text-center ${className}`}>Directions in</Text>}
    <View className={`${large ? className : "flex-row"}`} style={{ gap: 8 }}>
      {apps.map((app) => (
        <Button
          key={app}
          title={large ? NAME[app] : SHORT[app]}
          testID={`maps-${app}`}
          variant="secondary"
          size="md"
          className={large ? "" : "flex-1"}
          accessibilityLabel={`Directions in ${NAME[app]}`}
          onPress={() => { openDirections(place, app); onOpen?.(); }}
        />
      ))}
    </View>
    </View>
  );
}
