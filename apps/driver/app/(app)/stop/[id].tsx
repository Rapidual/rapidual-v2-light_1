import { useState } from "react";
import { View, ScrollView, Pressable, Linking, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Text, Card, Button, Badge } from "@rapidual/ui";
import { BAG_CUSTODY_LABEL, STOP_EXCEPTION_LABEL, isLaundryKind, stopKindLabel } from "@rapidual/utils";
import type { StopException } from "@rapidual/shared";
import { labelOfPrefs } from "@/lib/prefs";
import { colors } from "@/theme/tokens";
import { useOps } from "@/store/manifest";
import { capturePhoto, uploadCustody } from "@/lib/photos";
import { BagScanner } from "@/components/BagScanner";

export default function StopDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const stop = useOps((s) => s.manifest.stops.find((x) => x.id === id));
  const bags = useOps((s) => {
    const row = s.world.stops.find((x) => x.id === id);
    if (!row?.orderId || !isLaundryKind(row.kind)) return [];
    return s.world.bags.filter((b) => b.orderId === row.orderId);
  });
  const total = useOps((s) => s.manifest.stops.length);
  const scanStop = useOps((s) => s.scanStop);
  const startStop = useOps((s) => s.startStop);
  const completeStop = useOps((s) => s.completeStop);
  const markException = useOps((s) => s.markException);
  const saveProof = useOps((s) => s.saveProof);

  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<"capture" | "confirm" | "exception" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (!stop) {
    return (
      <SafeAreaView className="flex-1 bg-navy-900 items-center justify-center px-6" edges={["top"]}>
        <Text variant="label">This stop isn't on your route.</Text>
        <Button title="Back to route" variant="secondary" className="mt-4" testID="driver-back-route" accessibilityLabel="Back to route" onPress={() => router.back()} />
      </SafeAreaView>
    );
  }

  const laundry = isLaundryKind(stop.kind);
  const finished = stop.stopStatus === "completed" || stop.stopStatus === "exception";
  const tone = laundry ? "orange" : "navy";
  const action = laundry
    ? `${stop.kind === "laundry_return" || stop.kind === "redeliver" ? "Return" : "Pick up"} · ${stop.bagCount ?? bags.length} bag${(stop.bagCount ?? bags.length) === 1 ? "" : "s"}`
    : stop.kind === "retail_store_pickup"
      ? `Pick up · ${stop.parcelCount ?? 1} from ${stop.partner ?? stop.customerName}`
      : `Drop off · ${stop.parcelCount ?? 1} parcel${(stop.parcelCount ?? 1) === 1 ? "" : "s"}`;

  const navigate = () => {
    void startStop(stop.id);
    const dest = stop.lat && stop.lng ? `${stop.lat},${stop.lng}` : encodeURIComponent(stop.address);
    const url = Platform.select({
      ios: `http://maps.apple.com/?daddr=${dest}`,
      default: `https://www.google.com/maps/dir/?api=1&destination=${dest}`,
    });
    void Linking.openURL(url!);
  };

  const onScan = async (code: string) => {
    const err = await scanStop(stop.id, code);
    setMessage(err ?? `Scanned ${code.toUpperCase()}`);
  };

  const onCapture = async () => {
    setBusy("capture");
    try {
      const uri = await capturePhoto();
      if (!uri) return;
      setPhotoUri(uri);
      const stage = stop.stage ?? (stop.kind === "laundry_return" || stop.kind === "redeliver" ? "delivered" : "picked_up");
      if (stop.orderId && laundry) {
        const path = await uploadCustody(stop.orderId, stage, uri);
        await saveProof(stop.id, path ?? uri);
      } else {
        await saveProof(stop.id, uri);
      }
    } finally {
      setBusy(null);
    }
  };

  const onConfirm = async () => {
    setBusy("confirm");
    const err = await completeStop(stop.id);
    setBusy(null);
    if (err) {
      setMessage(err);
      return;
    }
    router.back();
  };

  const onException = async (exception: StopException) => {
    setBusy("exception");
    const err = await markException(stop.id, exception);
    setBusy(null);
    setMessage(err ?? STOP_EXCEPTION_LABEL[exception]);
    if (!err) router.back();
  };

  const confirmLabel = !laundry
    ? stop.kind === "retail_store_pickup" ? "Confirm store pickup" : "Confirm drop-off"
    : stop.kind === "laundry_return" || stop.kind === "redeliver" ? "Confirm delivery" : "Confirm pickup";

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <View className="px-5 pt-2">
        <View className="flex-row items-center justify-between">
          <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12}>
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
          <Text variant="label">Stop {stop.seq} of {total}</Text>
          <View style={{ width: 26 }} />
        </View>
      </View>

      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-4" showsVerticalScrollIndicator={false}>
        <View className="pt-3">
          <Badge label={stopKindLabel(stop.kind)} tone={tone} />
          <Text variant="title" className="mt-3">{action}</Text>
          <Text variant="label" className="mt-1">{stop.customerName}</Text>
          <Text variant="label" className="mt-0.5">{stop.address}</Text>
        </View>

        {stop.exception ? (
          <Card className="mt-4 flex-row items-center">
            <Ionicons name="warning" size={18} color={colors.orange} />
            <Text variant="body" className="ml-2">{STOP_EXCEPTION_LABEL[stop.exception]}</Text>
          </Card>
        ) : null}

        {stop.preferences ? (
          <Card className="mt-5">
            <Text variant="caption" className="tracking-wider">WASH PREFERENCES</Text>
            <View className="flex-row flex-wrap gap-2 mt-3">
              {labelOfPrefs(stop.preferences).map((l) => (
                <View key={l} className="rounded-full bg-navy-600 border border-navy-500 px-3 py-1.5">
                  <Text className="text-ink text-xs">{l}</Text>
                </View>
              ))}
            </View>
            {stop.preferences.notes ? (
              <View className="flex-row items-start gap-2 mt-3 pt-3 border-t border-navy-600/60">
                <Ionicons name="chatbox-ellipses" size={16} color={colors.orange} />
                <Text variant="body" className="flex-1 text-sm">{stop.preferences.notes}</Text>
              </View>
            ) : null}
          </Card>
        ) : null}

        {laundry && bags.length > 0 ? (
          <Card className="mt-4">
            <Text variant="caption" className="tracking-wider">BAGS</Text>
            {bags.map((bag) => {
              const scanned = (stop.scannedTags ?? []).some((t) => t.toUpperCase() === bag.tagId.toUpperCase());
              return (
                <View key={bag.id} className="flex-row items-center mt-3">
                  <Ionicons name={scanned ? "checkmark-circle" : "qr-code"} size={18} color={scanned ? colors.success : colors.inkMuted} />
                  <View className="ml-3 flex-1">
                    <Text variant="body" className="text-sm">{bag.tagId}</Text>
                    <Text variant="caption">{BAG_CUSTODY_LABEL[bag.custody]}</Text>
                  </View>
                </View>
              );
            })}
            <Text variant="caption" className="mt-3">The customer timeline moves when every bag has moved.</Text>
          </Card>
        ) : null}

        {stop.windowStart ? (
          <View className="flex-row items-center gap-2 mt-4">
            <Ionicons name="time-outline" size={16} color={colors.inkMuted} />
            <Text variant="label">Window {stop.windowStart}–{stop.windowEnd}</Text>
          </View>
        ) : null}

        {photoUri ? (
          <Card className="mt-4 flex-row items-center">
            <Image source={{ uri: photoUri }} style={{ width: 56, height: 56, borderRadius: 12 }} contentFit="cover" />
            <View className="ml-3 flex-1">
              <Text variant="body" className="text-sm">Custody photo captured</Text>
              <Text variant="caption" className="mt-0.5">Saved on this stop</Text>
            </View>
            <Ionicons name="checkmark-circle" size={22} color={colors.success} />
          </Card>
        ) : null}

        {message ? <Text className="text-primary text-sm mt-4">{message}</Text> : null}

        {!finished && laundry && scanning ? (
          <View className="mt-4">
            <BagScanner onScan={(code) => void onScan(code)} onClose={() => setScanning(false)} />
          </View>
        ) : null}

        {!finished ? (
          <View className="mt-5">
            <Text variant="caption" className="mb-2">EXCEPTION</Text>
            <View className="flex-row flex-wrap gap-2">
              {(["no_show", "wrong_bag_count", "damaged"] as const).map((exception) => (
                <Pressable
                  key={exception}
                  onPress={() => void onException(exception)}
                  disabled={busy !== null}
                  className="rounded-full bg-navy-700 border border-navy-600 px-3 py-2"
                >
                  <Text className="text-ink text-xs">{STOP_EXCEPTION_LABEL[exception]}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>

      {!finished ? (
        <View className="px-5 pb-4">
          {laundry ? (
            <Button title={scanning ? "Scanner open" : "Scan bag"} testID="scan-bag" variant="secondary" onPress={() => setScanning(true)} className="mb-2" />
          ) : null}
          <Button title="Navigate" variant="secondary" onPress={navigate} className="mb-2" />
          <View className="flex-row gap-2.5">
            <Button title={busy === "capture" ? "Opening…" : "Capture"} variant="secondary" loading={busy === "capture"} onPress={onCapture} className="flex-1" />
            <Button title={confirmLabel} testID="stop-confirm" accessibilityLabel={confirmLabel} loading={busy === "confirm"} onPress={onConfirm} className="flex-[1.4]" />
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}
