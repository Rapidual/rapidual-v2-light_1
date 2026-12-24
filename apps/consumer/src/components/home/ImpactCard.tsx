import { useEffect, useState } from "react";
import { View, Pressable, Animated, AccessibilityInfo, Easing, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { Text } from "@rapidual/ui";
import type { ImpactSnapshot } from "@/data/repo";
import { measuredMiles } from "@/lib/impact";

const NAVY = "#1B365D";
const NAVY_PRESSED = "#162B4A";
const TILE = "rgba(255,255,255,0.09)";
const WHITE = "#FFFFFF";
const WHITE_72 = "rgba(255,255,255,0.72)";

/** Home card view. Numbers render only when status is ok. */
export type HomeImpactState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ok"; data: ImpactSnapshot };

export function ImpactCard({
  state,
  onRetry,
  onDetails,
  fontScale,
}: {
  state: HomeImpactState;
  onRetry: () => void;
  onDetails: () => void;
  /** Overrides the system font scale. Tests use this for the AX stack. */
  fontScale?: number;
}) {
  const windowScale = useWindowDimensions().fontScale;
  const scale = fontScale ?? windowScale;
  if (state.status === "error") {
    return (
      <View testID="home-impact-card" className="mt-4 p-4 rounded-3xl bg-surface border border-line" accessibilityRole="alert">
        <View className="flex-row">
          <Ionicons name="warning" size={20} color="#B3261E" />
          <View className="flex-1 ml-2">
            <Text variant="headline" className="text-danger">Couldn't load your impact</Text>
            <Text variant="footnote" className="mt-1">Your bags and orders aren't affected.</Text>
          </View>
        </View>
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel="Try again"
          testID="home-impact-retry"
          className="mt-4 rounded-2xl bg-surface-2 flex-row items-center justify-center"
          style={{ minHeight: 44 }}
        >
          <Ionicons name="refresh" size={16} color={NAVY} />
          <Text variant="headline" className="ml-2">Try again</Text>
        </Pressable>
      </View>
    );
  }

  if (state.status !== "ok") return <ImpactSkeleton />;

  const { data } = state;
  const stacked = scale >= 1.6;
  const fresh = data.ordersCounted === 0 && data.bagsWashed === 0 && data.storeStopsShared === 0;
  const tiles = impactTiles(data);
  const measured = [
    "Your impact.",
    fresh ? "Your first pickup starts your impact." : "",
    ...tiles.map((tile) => tile.spoken),
  ].filter(Boolean).join(" ");

  return (
    <View testID="home-impact-card" className="mt-4">
      <LinearGradient colors={[NAVY, NAVY_PRESSED]} style={{ borderRadius: 24, padding: 16 }}>
        <View accessible accessibilityLabel={measured}>
          <View className="flex-row items-center pr-16">
            <Ionicons name="leaf" size={16} color="#FFC61E" />
            <Text variant="eyebrow" className="ml-2" style={{ color: WHITE }}>Your impact</Text>
          </View>
          {fresh ? (
            <Text variant="title2" className="mt-3" style={{ color: WHITE }}>Your first pickup starts your impact</Text>
          ) : null}
          <View className="flex-row flex-wrap mt-3" style={{ gap: 12 }}>
            {tiles.map((tile, index) => {
              const span = stacked || (tiles.length % 2 === 1 && index === tiles.length - 1);
              return (
                <View key={tile.id} testID={`home-impact-tile-${tile.id}`} style={{ width: span ? "100%" : "48%" }}>
                  <ImpactTile value={tile.value} label={tile.label} source={tile.source} muted={fresh && (tile.id === "bags" || tile.id === "stops")} />
                </View>
              );
            })}
          </View>
          <Text className="mt-3" style={{ color: WHITE, fontSize: 12, lineHeight: 16, fontWeight: "500" }}>
            Measured from counted orders · How it's calculated
          </Text>
        </View>
        <Pressable
          onPress={onDetails}
          accessibilityRole="button"
          accessibilityLabel="Details"
          testID="home-impact-details"
          className="absolute right-4 top-4 flex-row items-center justify-center"
          style={{ minHeight: 44, minWidth: 44 }}
        >
          <Text style={{ color: WHITE, fontSize: 14, fontWeight: "600" }}>Details</Text>
          <Ionicons name="chevron-forward" size={14} color={WHITE} />
        </Pressable>
      </LinearGradient>
    </View>
  );
}

type ImpactTileModel = {
  id: "bags" | "stops" | "miles" | "co2";
  value: string;
  label: string;
  source: string;
  spoken: string;
};

/** Miles and CO₂ get a tile only once a route was measured. */
export function impactTiles(data: ImpactSnapshot, fresh = data.ordersCounted === 0 && data.bagsWashed === 0 && data.storeStopsShared === 0): ImpactTileModel[] {
  const tiles: ImpactTileModel[] = [
    {
      id: "bags",
      value: String(data.bagsWashed),
      label: "Bags washed",
      source: fresh ? "after your first count" : "counted at WashHQ",
      spoken: `${data.bagsWashed} bags washed.`,
    },
    {
      id: "stops",
      value: String(data.storeStopsShared),
      label: "Store stops on your routes",
      source: fresh ? "after your first route day" : "store pickups on your laundry days",
      spoken: `${data.storeStopsShared} store stops on your routes.`,
    },
  ];
  const route = measuredMiles(data);
  if (route) {
    tiles.push({
      id: "miles",
      value: String(route.miles),
      label: "Miles saved",
      source: "measured route distance",
      spoken: `${route.miles} miles saved.`,
    });
  }
  if (route?.co2Kg) {
    tiles.push({
      id: "co2",
      value: String(route.co2Kg),
      label: "CO₂ avoided",
      source: "measured route distance",
      spoken: `${route.co2Kg} kilograms of CO2 avoided.`,
    });
  }
  return tiles;
}

function ImpactTile({
  value,
  label,
  source,
  muted = false,
}: {
  value: string;
  label: string;
  source?: string;
  muted?: boolean;
}) {
  const ink = muted ? WHITE_72 : WHITE;
  return (
    <View className="p-3" style={{ flexGrow: 1, flexBasis: "46%", borderRadius: 16, backgroundColor: TILE }}>
      <Text style={{ color: ink, fontSize: 34, lineHeight: 40, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{value}</Text>
      <Text style={{ color: WHITE, fontSize: 14, lineHeight: 18, fontWeight: "600" }}>{label}</Text>
      {source ? <Text style={{ color: WHITE, fontSize: 12, lineHeight: 16, fontWeight: "500" }}>{source}</Text> : null}
    </View>
  );
}

function ImpactSkeleton() {
  const [reduce, setReduce] = useState(false);
  const [shift] = useState(() => new Animated.Value(0));

  useEffect(() => {
    let on = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (on) setReduce(value);
    });
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => {
      on = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (reduce) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shift, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(shift, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduce, shift]);

  const opacity = reduce ? 1 : shift.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.7] });

  return (
    <View
      testID="home-impact-card"
      accessibilityLabel="Loading your impact"
      accessibilityState={{ busy: true }}
      className="mt-4"
    >
      <LinearGradient colors={[NAVY, NAVY_PRESSED]} style={{ borderRadius: 24, padding: 16 }}>
        <View className="h-3 w-24 rounded-full" style={{ backgroundColor: TILE }} />
        <View className="flex-row mt-4" style={{ gap: 12 }}>
          <SkeletonTile opacity={opacity} />
          <SkeletonTile opacity={opacity} />
        </View>
      </LinearGradient>
    </View>
  );
}

function SkeletonTile({ opacity }: { opacity: Animated.AnimatedInterpolation<number> | number }) {
  return (
    <Animated.View style={{ flex: 1, height: 96, borderRadius: 16, backgroundColor: TILE, opacity }} />
  );
}
