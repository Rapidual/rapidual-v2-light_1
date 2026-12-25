import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { clockLabel } from "@rapidual/shared";
import { Text, useTheme } from "@rapidual/ui";
import type { LiveSpot } from "@/hooks/useLiveSpot";
import { TrackMap } from "./TrackMap";
import type { LatLng } from "./types";

const start = (who: string) => who.charAt(0).toUpperCase() + who.slice(1);

/** What the map can't say by itself. Always one line, so nothing moves when the signal comes and goes. */
export function signalWords(live: LiveSpot, who: string, next: boolean): string {
  const from = live.seenAt === null ? "" : ` This is from ${clockLabel(new Date(live.seenAt))}.`;
  switch (live.signal) {
    case "live": return `${start(who)} is on the map now.`;
    case "driver_quiet": return `${start(who)}'s phone lost signal.${from}`;
    case "phone_quiet": return `You're offline.${from}`;
    default: return next ? `You'll see ${who} here once their phone reports in.` : `You'll see ${who} here when you're next.`;
  }
}

/** The driver and the door. The map keeps its place through a lost signal, on either phone. */
export function LiveMap({ live, door, who, next, height = 220, testID }: { live: LiveSpot; door: LatLng; who: string; /** This door is the driver's next stop. */ next: boolean; height?: number; testID?: string }) {
  const { colors } = useTheme();
  const words = signalWords(live, who, next);
  const quiet = live.signal === "driver_quiet" || live.signal === "phone_quiet";
  return (
    <View testID={testID} accessible accessibilityRole="image" accessibilityLabel={`Map. ${words}`}>
      <TrackMap driver={live.spot} destination={door} stale={live.signal !== "live"} height={height} />
      <View className="flex-row items-center mt-2" style={{ minHeight: 20 }}>
        <Ionicons name={quiet ? "cloud-offline-outline" : live.signal === "live" ? "ellipse" : "time-outline"} size={quiet ? 16 : live.signal === "live" ? 9 : 15} color={live.signal === "live" ? colors.primary : colors.ink3} />
        <Text variant="footnote" className="ml-2 flex-1" testID={testID ? `${testID}-signal` : undefined}>{words}</Text>
      </View>
    </View>
  );
}
