import { useEffect, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { isRoutableCoordinate } from "@rapidual/logistics-engine";
import { EmptyState, Text, useBarEnd, useLargeText } from "@rapidual/ui";
import { useGoBack } from "@/hooks/useGoBack";
import { hasCoords } from "@/staff/components/map/projection";
import { loadWashHq, type WashHqPoint } from "@/staff/data/depot";
import { useDriverPosition } from "@/staff/lib/location";
import { useColors } from "@/theme/tokens";
import { KindMark, kindOf } from "@/staff/route/kinds";
import { rowEta, rowTitle } from "@/staff/route/RouteDay";
import { pinsOf, RouteMap } from "@/staff/route/RouteMap";
import { useRouteDay } from "@/staff/route/useRouteDay";

/** The whole day on one map, with the list that explains it. */
export default function RouteMapScreen() {
  const colors = useColors();
  const goBack = useGoBack("/(drive)/manifest");
  const router = useRouter();
  const day = useRouteDay();
  const position = useDriverPosition();
  const driver = position && isRoutableCoordinate(position.lat, position.lng) ? position : null;
  const [washHq, setWashHq] = useState<WashHqPoint | null>(null);
  useEffect(() => { void loadWashHq().then((load) => setWashHq(load.status === "ready" ? load.point : null)); }, []);
  const [panel, setPanel] = useState(0);
  const { height } = useWindowDimensions();
  const bottom = useBarEnd();
  const large = useLargeText();
  const insets = useSafeAreaInsets();
  const pins = pinsOf(day.rows, washHq);
  const missing = day.rows.filter((r) => r.type === "stop" && !hasCoords(r.stop)).length;

  return (
    <View className="flex-1 bg-bg" testID="route-map">
      <View className="absolute top-0 left-0 right-0 bottom-0" accessible accessibilityRole="image" accessibilityLabel={"Map of the stops left, numbered like the list below"}>
        <RouteMap pins={pins} driver={driver} coveredTop={64 + insets.top} coveredBottom={panel} />
      </View>
      <SafeAreaView edges={["top"]} className="flex-1" pointerEvents="box-none">
        <View className="px-4 pt-2 flex-row items-center" pointerEvents="box-none">
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="rounded-full bg-surface border border-line items-center justify-center active:opacity-80" style={{ width: 48, height: 48 }}>
            <Ionicons name="chevron-back" size={24} color={colors.ink} />
          </Pressable>
        </View>
        <View className="flex-1" pointerEvents="none" />
        <View className="rounded-t-3xl bg-surface border-t border-line" style={{ maxHeight: height * 0.46 }} onLayout={(e) => setPanel(Math.round(e.nativeEvent.layout.height))}>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: bottom }} showsVerticalScrollIndicator={false}>
            {day.rows.length === 0 ? (
              <EmptyState testID="route-map-empty" icon={<Ionicons name="checkmark-circle-outline" size={32} color={colors.ink3} />} title="Nothing left on your route" body="New stops show up here." action={{ label: "Back", onPress: goBack, testID: "route-map-back" }} />
            ) : (
              <>
                <Text variant="heading" accessibilityRole="header">{day.rows.length} left</Text>
                {missing > 0 ? <Text variant="footnote" className="mt-1" testID="route-map-missing">{missing} {missing === 1 ? "stop has" : "stops have"} no map pin. Navigate by address.</Text> : null}
                {day.rows.map((row, i) => {
                  const eta = rowEta(row, day.times);
                  const title = rowTitle(row, day.aboard);
                  const who = row.type === "stop" ? row.stop.customerName : "WashHQ";
                  return (
                    <Pressable
                      key={row.key}
                      disabled={row.type !== "stop"}
                      onPress={() => { if (row.type === "stop") router.push(`/(drive)/stop/${row.stop.id}`); }}
                      accessibilityRole={row.type === "stop" ? "button" : undefined}
                      accessibilityLabel={[`Stop ${i + 1}`, title, who, eta ? `about ${eta}` : null].filter(Boolean).join(". ")}
                      testID={`route-map-row-${row.key}`}
                      className={`${large ? "" : "flex-row items-center"} active:opacity-80`}
                      style={{ minHeight: 64, paddingVertical: 8, gap: 14 }}
                    >
                      <KindMark kind={row.type === "stop" ? kindOf(row.stop.kind) : "depot_unload"} n={i + 1} size={40} />
                      <View className={large ? "" : "flex-1"}><Text variant="headline">{title}</Text><Text variant="footnote" className="mt-0.5">{who}</Text></View>
                      {eta ? <Text variant="headline">{eta}</Text> : null}
                    </Pressable>
                  );
                })}
              </>
            )}
          </ScrollView>
        </View>
      </SafeAreaView>
    </View>
  );
}
