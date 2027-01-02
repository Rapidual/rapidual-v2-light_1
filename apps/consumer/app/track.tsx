import { bagName } from "@/lib/bagName";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { EtaText, Text, Card, Badge, useScrollEnd, Button, EmptyState, useLargeText } from "@rapidual/ui";
import type { DriverLocationPayload } from "@rapidual/shared";
import { BAG_CUSTODY_LABEL, stageLabel } from "@rapidual/utils";
import { useColors } from "@/theme/tokens";
import type { LaundryTracking } from "@/data/laundryTracking";
import { isEnRoute, trackDriver, trackHeadline, trackingHeadline, type TrackedOrder } from "@/data/track";
import { useTrackedOrder } from "@/hooks/useTrackedOrder";
import { LoadState } from "@/components/LoadState";
import { LiveMap } from "@/components/map/LiveMap";
import { QUIET_MS, useLiveSpot, useNow } from "@/hooks/useLiveSpot";
import { useOnline } from "@/store/online";
import { OrderHelp } from "@/components/order/OrderHelp";
import { CustodyTimeline } from "@/components/track/CustodyTimeline";
import { LaundryTimeline } from "@/updates/LaundryTimeline";
import { useTimeline } from "@/updates/data";
import { pickCustodyPhoto, uploadCustodyPhoto } from "@/lib/photos";
import { ChargeAttention } from "@/components/PaymentNeeded";
import { countedChargeStatus } from "@/data/unpaidCharge";
import { useChargeAttention } from "@/hooks/useChargeAttention";
import { useCountedCharge } from "@/hooks/useCountedCharge";
import { CountedChargeCard } from "@/components/CountedChargeCard";
import { useBagTags } from "@/hooks/useBagTags";
import { MissingBagNote } from "@/components/track/MissingBagNote";
import { useCare } from "@/lib/care";
import { BagTimes } from "@/components/track/BagTimes";
import { AddToLaundryRun } from "@/sameday/LaundryRun";
import { RatePrompt } from "@/components/track/RatePrompt";

function Header({ title, caption, bags }: { title: string; caption?: string; bags?: number }) {
  const colors = useColors();
  const router = useRouter();
  const large = useLargeText();
  const badge = bags ? <Badge label={`${bags} ${bags === 1 ? "bag" : "bags"}`} tone="navy" /> : null;
  return (
    <View className="flex-row items-center pt-2 pb-4">
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace("/activity"))}
        accessibilityRole="button"
        accessibilityLabel="Go back"
        testID="track-back"
        className="mr-3 items-center justify-center active:opacity-70"
        style={{ width: 44, height: 44 }}
      >
        <Ionicons name="chevron-back" size={26} color={colors.ink} />
      </Pressable>
      <View className="flex-1">
        <Text variant="title" accessibilityRole="header">{title}</Text>
        {caption ? <Text variant="caption">{caption}</Text> : null}
        {large && badge ? <View className="mt-2">{badge}</View> : null}
      </View>
      {large ? null : badge}
    </View>
  );
}

export default function Track() {
  const colors = useColors();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === "string" ? params.id : "";
  const { status, order, live, tracking, heardAt, refresh } = useTrackedOrder(id);
  if (order) return <TrackBody key={order.id} order={order} live={live} tracking={tracking} heardAt={heardAt} refresh={refresh} />;
  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]}>
      <View className="flex-1 px-5">
      <Header title="Track" />
      {status === "missing" ? (
        <EmptyState
          testID="track-empty"
          icon={<Ionicons name="navigate-outline" size={32} color={colors.ink3} />}
          title="No order to track here"
          body={id ? "It may have been canceled, or it belongs to a different sign-in." : "Pick an order to follow it on the map."}
          action={{ label: "See your orders", onPress: () => router.replace("/(tabs)/activity"), testID: "track-orders" }}
          secondary={{ label: "Book a pickup", onPress: () => router.replace("/schedule"), testID: "track-book" }}
        />
      ) : (
        <LoadState status={status === "error" ? "error" : "loading"} what="this order" onRetry={() => void refresh()} testID="track" />
      )}
      </View>
    </SafeAreaView>
  );
}

function TrackBody({ order, live, tracking, heardAt, refresh }: { order: TrackedOrder; live: DriverLocationPayload | null; tracking: LaundryTracking | null; heardAt: number | null; refresh: () => Promise<void> }) {
  const colors = useColors();
  const scrollEnd = useScrollEnd();
  const router = useRouter();
  const bags = useBagTags(order.id);
  const bagTimes = useCare("bagTimes");
  const [photo, setPhoto] = useState<"idle" | "saving" | "failed">("idle");
  const attention = useChargeAttention(order.id);
  const counted = useCountedCharge(order.id);
  const line = useTimeline("laundry", order.id);
  const onTheWay = isEnRoute(order.stage);
  const now = useNow(onTheWay || tracking !== null);
  const connected = useOnline((s) => s.online);
  const reachable = connected && (heardAt == null || now - heardAt < QUIET_MS);
  // The leg too: the drive back is a new trip.
  const spot = useLiveSpot(onTheWay || tracking ? `${order.id} ${order.stage}` : null, live, reachable, heardAt ?? live);
  const headline = tracking ? trackingHeadline(order, tracking, new Date(now), reachable) : trackHeadline(order, reachable ? live : null, new Date(now));
  const driver = trackDriver(order);
  const next = tracking ? tracking.ahead === 0 : live?.nextOrderId === order.id;

  const onCapture = async () => {
    setPhoto("saving");
    try {
      const uri = await pickCustodyPhoto();
      if (!uri) {
        setPhoto("idle");
        return;
      }
      const saved = await uploadCustodyPhoto(order.id, order.stage, uri);
      if (saved) await refresh();
      setPhoto(saved ? "idle" : "failed");
    } catch {
      setPhoto("failed");
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingBottom: scrollEnd }} showsVerticalScrollIndicator={false}>
        <Header title={stageLabel(order.stage)} caption={`Order #${order.id.slice(-4).toUpperCase()}`} bags={order.bagCount} />
        <ChargeAttention
          className="pb-4"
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

        <Card
          elevated
          testID="track-eta"
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={[headline.label, headline.live ? "Live" : null, headline.value, headline.detail].filter(Boolean).join(". ")}
        >
          <View className="flex-row items-center justify-between">
            <Text variant="label">{headline.label}</Text>
            {headline.live ? (
              <View className="flex-row items-center">
                <View className="w-2 h-2 rounded-full bg-success mr-1.5" />
                <Text variant="caption" className="text-success">Live</Text>
              </View>
            ) : null}
          </View>
          <EtaText variant="display" className="mt-1">{headline.value}</EtaText>
          {headline.detail ? <Text variant="body" className="mt-1">{headline.detail}</Text> : null}
        </Card>

        <MissingBagNote orderId={order.id} pulse={bags.tags.map((t) => `${t.id}${t.custody}`).join()} />

        {(onTheWay || tracking) && order.address ? (
          <View className="mt-4">
            <LiveMap testID="track-map" live={spot} door={order.address} who={tracking?.driver ?? (driver?.assigned && driver.title !== "Your driver" ? driver.title : "your driver")} next={next} />
          </View>
        ) : null}

        {counted ? (
          <View className="mt-4">
            <CountedChargeCard charge={counted} onReceipt={() => router.push(`/receipt/${order.id}`)} />
          </View>
        ) : null}

        {driver ? (
          <Card className="mt-4 flex-row items-center" testID="track-driver">
            <View className="w-12 h-12 rounded-full bg-navy-600 items-center justify-center">
              <Ionicons name={driver.assigned ? "person" : "hourglass-outline"} size={22} color={colors.orange} />
            </View>
            <View className="flex-1 ml-4">
              <Text variant="heading">{driver.title}</Text>
              <Text variant="caption" className="mt-0.5">{driver.detail}</Text>
              {tracking && (tracking.vehicle || tracking.plate) ? <Text variant="footnote" className="mt-0.5" testID="track-car">{[tracking.vehicle, tracking.plate].filter(Boolean).join(" · ")}</Text> : null}
            </View>
          </Card>
        ) : null}

        <AddToLaundryRun orderId={order.id} className="mt-4" />

        {order.stage === "delivered" ? <RatePrompt orderId={order.id} /> : null}

        <View className="flex-row gap-3 mt-4">
          <Pressable
            onPress={() => router.push(`/bag-tags/${order.id}`)}
            accessibilityRole="button"
            accessibilityLabel="Bag tags"
            className="flex-1 flex-row items-center justify-center rounded-2xl bg-navy-700 border border-navy-600/60 py-3 active:opacity-80"
          >
            <Ionicons name="qr-code" size={18} color={colors.orange} />
            <Text className="text-ink font-semibold ml-2">Bag tags</Text>
          </Pressable>
        </View>

        <Text variant="heading" className="mt-7 mb-4">Where your bags have been</Text>
        {line && !line.ended ? (
          <LaundryTimeline line={line} order={order} photo={photo} onCapture={() => void onCapture()} bill={attention.charge ? { words: countedChargeStatus(attention.charge.kind, attention.charge.bagCount), onPress: () => router.push(`/receipt/${order.id}`) } : null} />
        ) : (
          <CustodyTimeline
            order={order}
            photo={photo}
            onCapture={() => void onCapture()}
            paymentNeeded={attention.charge ? {
              bagCount: attention.charge.bagCount,
              statusLine: countedChargeStatus(attention.charge.kind, attention.charge.bagCount),
              onReceipt: () => router.push(`/receipt/${order.id}`),
            } : null}
          />
        )}

        <Text variant="heading" className="mt-2 mb-3">Bags</Text>
        <Card>
          {bags.tags.length === 0 ? (
            <Text variant="caption" testID="track-bags-empty">
              {bags.status === "loading" ? "Loading your bags." : bags.status === "error" ? "Couldn't load your bags." : "Bag tags show here once they're issued."}
            </Text>
          ) : null}
          {bags.status === "error" ? <Button title="Try again" variant="ghost" size="md" onPress={bags.refresh} testID="track-bags-retry" /> : null}
          {bagTimes ? bags.tags.map((tag) => <BagTimes key={tag.id} tag={tag} scans={order.bagScans[tag.id] ?? []} />) : bags.tags.map((tag) => (
            <View key={tag.id} className="flex-row flex-wrap items-center py-2">
              <Ionicons name="qr-code" size={16} color={colors.orange} />
              {/* All capitals, so it runs wider than words do. */}
              <Text variant="body" className="ml-3 text-sm" maxFontSizeMultiplier={2.2} style={{ flexGrow: 1, flexShrink: 1 }}>{bagName(tag)}</Text>
              <Text variant="caption">{BAG_CUSTODY_LABEL[tag.custody]}</Text>
            </View>
          ))}
          {bags.tags.length > 1 ? <Text variant="caption" className="mt-2">The timeline follows the slowest bag.</Text> : null}
        </Card>
        <OrderHelp order={{ id: order.id, stage: order.stage, bags: order.bagCount, driverName: driver?.assigned ? order.driver?.name : null }} />
      </ScrollView>
    </SafeAreaView>
  );
}
