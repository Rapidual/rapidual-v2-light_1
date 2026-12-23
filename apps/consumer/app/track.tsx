import { useEffect, useState } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { EtaText, Text, Card, Badge } from "@rapidual/ui";
import type { Order } from "@rapidual/shared";
import { BAG_CUSTODY_LABEL, stageLabel, etaText } from "@rapidual/utils";
import { colors } from "@/theme/tokens";
import { useTrackedOrder } from "@/hooks/useTrackedOrder";
import { useLocalSearchParams, useRouter } from "expo-router";
import { TrackMap } from "@/components/map/TrackMap";
import { CustodyTimeline } from "@/components/track/CustodyTimeline";
import { pickCustodyPhoto, uploadCustodyPhoto } from "@/lib/photos";
import { fetchTrackedOrder } from "@/lib/orders";
import { ChargeAttention } from "@/components/PaymentNeeded";
import { countedChargeStatus } from "@/data/unpaidCharge";
import { useChargeAttention } from "@/hooks/useChargeAttention";
import { useCountedCharge } from "@/hooks/useCountedCharge";
import { CountedChargeCard } from "@/components/CountedChargeCard";
import { useBagTags } from "@/hooks/useBagTags";

const ACTIVE = ["driver_enroute_pickup", "driver_enroute_delivery"];

export default function Track() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === "string" ? params.id : "";
  const [order, setOrder] = useState<Order | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!id) {
      setOrder(null);
      setReady(true);
      return;
    }
    void fetchTrackedOrder(id).then((row) => {
      setOrder(row);
      setReady(true);
    });
  }, [id]);
  if (!ready) {
    return (
      <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]} testID="track-loading" accessibilityLabel="Loading this order">
        <Text variant="label" className="px-5 pt-6">Loading this order.</Text>
      </SafeAreaView>
    );
  }
  if (!order) {
    return (
      <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]} testID="track-empty" accessibilityLabel="No order to track. Open an order from your activity to follow it.">
        <Text variant="title" className="px-5 pt-6">No order to track</Text>
        <Text variant="label" className="px-5 mt-2">Open an order from your activity to follow it.</Text>
      </SafeAreaView>
    );
  }
  return <TrackBody key={order.id} order={order} />;
}

function TrackBody({ order: initial }: { order: Order }) {
  const router = useRouter();
  const { order, path, driver, destination, etaMinutes, isLive, addPhoto } = useTrackedOrder(initial);
  const bags = useBagTags(order.id);
  const [capturing, setCapturing] = useState(false);
  const attention = useChargeAttention(order.id);

  const onCapture = async () => {
    setCapturing(true);
    try {
      const uri = await pickCustodyPhoto();
      if (uri) addPhoto(await uploadCustodyPhoto(order, order.stage, uri));
    } finally {
      setCapturing(false);
    }
  };

  const counted = useCountedCharge(order.id);
  const enRoute = ACTIVE.includes(order.stage);

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-8" showsVerticalScrollIndicator={false}>
        <ChargeAttention
          className="pt-2"
          load={attention.load}
          charge={attention.charge}
          busy={attention.busy}
          message={attention.message}
          toast={attention.toast}
          notice={attention.notice}
          onVerify={() => void attention.onVerify()}
          onUpdateCard={() => void attention.onUpdateCard()}
          onRetry={() => void attention.refresh()}
        />
        <View className="flex-row items-center justify-between pt-2 pb-4">
          <View>
            <Text variant="label">Order #{order.id.slice(-4)}</Text>
            <Text variant="title">{stageLabel(order.stage)}</Text>
          </View>
          <Badge label={`${order.bagCount} bags`} tone="navy" />
        </View>

        {counted ? (
          <View className="mb-4">
            <CountedChargeCard charge={counted} onReceipt={() => router.push(`/receipt/${order.id}`)} />
          </View>
        ) : null}

        {driver && destination ? (
          <TrackMap path={path} driver={driver} destination={destination} height={220} />
        ) : (
          <Card>
            <Text variant="heading" className="text-base">No live map yet</Text>
            <Text variant="caption" className="mt-1">The map appears when your driver shares a location.</Text>
          </Card>
        )}

        {/* Driver / ETA */}
        <Card elevated className="mt-4 flex-row items-center">
          <View className="w-12 h-12 rounded-full bg-primary/15 items-center justify-center">
            <Ionicons name="car" size={22} color={colors.orange} />
          </View>
          <View className="flex-1 ml-4">
            <Text variant="heading">{order.driver?.name ?? "Driver"}</Text>
            <Text variant="caption" className="mt-0.5">{order.driver?.vehicle}</Text>
          </View>
          <View className="items-end">
            <Text variant="caption">{isLive ? "Live ETA" : enRoute ? "ETA" : "Update"}</Text>
            {isLive ? (
              <EtaText variant="heading" className="text-primary">{etaText(etaMinutes)}</EtaText>
            ) : (
              <Text variant="heading" className="text-primary">No live location yet</Text>
            )}
            {isLive ? (
              <View className="flex-row items-center mt-1">
                <View className="w-1.5 h-1.5 rounded-full bg-success mr-1" />
                <Text variant="caption" className="text-success">Live GPS</Text>
              </View>
            ) : null}
          </View>
        </Card>

        <View className="flex-row gap-3 mt-3">
          <Pressable onPress={() => router.push(`/bag-tags/${order.id}`)} className="flex-1 flex-row items-center justify-center rounded-2xl bg-navy-700 border border-navy-600/60 py-3 active:opacity-80">
            <Ionicons name="qr-code" size={18} color={colors.orange} />
            <Text className="text-ink font-semibold ml-2">Bag tags</Text>
          </Pressable>
          <Pressable onPress={() => router.push(`/report/${order.id}`)} className="flex-1 flex-row items-center justify-center rounded-2xl bg-navy-700 border border-navy-600/60 py-3 active:opacity-80">
            <Ionicons name="alert-circle" size={18} color={colors.orange} />
            <Text className="text-ink font-semibold ml-2">Report</Text>
          </Pressable>
        </View>

        <Text variant="heading" className="mt-7 mb-3">Bags</Text>
        <Card className="mb-6">
          {bags.tags.length === 0 ? (
            <Text variant="caption" testID="track-bags-empty">
              {bags.status === "loading" ? "Loading your bags." : bags.status === "error" ? "Couldn't load your bags." : "Bag tags show here once they're issued."}
            </Text>
          ) : null}
          {bags.tags.map((tag) => (
            <View key={tag.id} className="flex-row items-center py-2">
              <Ionicons name="qr-code" size={16} color={colors.orange} />
              <Text variant="body" className="ml-3 flex-1 text-sm">{tag.tagId}</Text>
              <Text variant="caption">{BAG_CUSTODY_LABEL[tag.custody]}</Text>
            </View>
          ))}
          {bags.tags.length > 1 ? <Text variant="caption" className="mt-2">The timeline follows the slowest bag.</Text> : null}
        </Card>

        <Text variant="heading" className="mb-4">Chain of custody</Text>
        <CustodyTimeline
          order={order}
          capturing={capturing}
          onCapture={onCapture}
          paymentNeeded={attention.charge ? {
            bagCount: attention.charge.bagCount,
            statusLine: countedChargeStatus(attention.charge.kind, attention.charge.bagCount),
            onReceipt: () => router.push(`/receipt/${order.id}`),
          } : null}
        />
      </ScrollView>
    </SafeAreaView>
  );
}
