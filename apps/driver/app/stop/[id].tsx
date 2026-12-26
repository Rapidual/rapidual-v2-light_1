import { useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { Button, Card, EmptyState, Text } from "@rapidual/ui";
import { BagScanner } from "@/components/BagScanner";
import { NavHandoff } from "@/components/NavHandoff";
import { enqueueAction, queue } from "@/offline/runtime";
import { useSyncStatus } from "@/offline/useSyncStatus";
import { useRoute } from "@/store/route";
import { useSession } from "@/store/session";
import { kindLabel, withPending } from "@/world";

export default function StopScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const userId = useSession((s) => s.session?.user.id ?? "");
  const world = useRoute((s) => s.world);
  useSyncStatus();
  const live = withPending(world, userId ? queue.pending(userId) : []);
  const stop = live.stops.find((row) => row.id === id);
  const bags = stop?.orderId ? live.bags.filter((bag) => bag.orderId === stop.orderId) : [];
  const [message, setMessage] = useState<string | null>(null);

  if (!stop) {
    return (
      <SafeAreaView className="flex-1 bg-bg px-4 pt-6">
        <EmptyState title="This stop isn't on your route" body="Dispatch may have moved it." action={{ label: "Back to route", onPress: () => router.replace("/") }} />
      </SafeAreaView>
    );
  }

  const act = async (work: () => Promise<void>) => {
    if (!userId) return;
    await work();
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]}>
      <ScrollView className="flex-1 px-4" contentContainerStyle={{ paddingBottom: 40 }}>
        <Button title="Back to route" variant="ghost" size="md" onPress={() => router.back()} />
        <Text variant="caption" className="mt-2 text-ink-3">
          {kindLabel(stop.kind)}
        </Text>
        <Text variant="title1" className="mt-1">
          {stop.customerName}
        </Text>
        <Text variant="body" className="mt-1 text-ink-2">
          {stop.address}
        </Text>
        {stop.notes ? (
          <Text variant="footnote" className="mt-2">
            {stop.notes}
          </Text>
        ) : null}

        <Card className="mt-4">
          <NavHandoff
            place={{ lat: stop.lat, lng: stop.lng, address: stop.address, coordSource: stop.coordSource }}
            onOpen={() =>
              void act(async () => {
                await enqueueAction(userId, { type: "stop_status", stopId: stop.id, to: "enroute" });
              })
            }
          />
        </Card>

        <View className="mt-3" style={{ gap: 8 }}>
          <Button
            title="I'm here"
            testID="stop-arrived"
            variant="secondary"
            onPress={() =>
              void act(async () => {
                await enqueueAction(userId, {
                  type: "arrived",
                  stopId: stop.id,
                  lat: stop.lat,
                  lng: stop.lng,
                  observedAt: new Date().toISOString(),
                  source: "tap",
                });
                setMessage("Arrival saved on this phone.");
              })
            }
          />
        </View>

        {bags.length > 0 ? (
          <Card className="mt-4">
            <Text variant="headline">
              Bags {stop.scannedTags.length} of {stop.expectedBagCount ?? bags.length}
            </Text>
            <View className="mt-3">
              <BagScanner
                onScan={(tag) =>
                  void act(async () => {
                    const known = bags.some((bag) => bag.tagId.trim().toUpperCase() === tag.trim().toUpperCase());
                    if (!known) {
                      setMessage("That bag is not on this order");
                      return;
                    }
                    await enqueueAction(userId, { type: "bag_scan", stopId: stop.id, tag });
                    setMessage(`Saved ${tag}`);
                  })
                }
              />
            </View>
          </Card>
        ) : null}

        <Button
          title="Take proof photo"
          variant="secondary"
          className="mt-4"
          onPress={() =>
            void act(async () => {
              const cam = await ImagePicker.requestCameraPermissionsAsync();
              const result = cam.granted
                ? await ImagePicker.launchCameraAsync({ quality: 0.6 })
                : await ImagePicker.launchImageLibraryAsync({ quality: 0.6, mediaTypes: ["images"] });
              const uri = result.canceled ? null : result.assets[0]?.uri;
              if (!uri) return;
              const path = `${userId}/${stop.orderId ?? stop.id}/proof-${Date.now()}.jpg`;
              await enqueueAction(userId, {
                type: "proof_photo",
                stopId: stop.id,
                uri,
                path,
                orderId: stop.orderId,
                stage: stop.kind === "laundry_pickup" || stop.kind === "pickup" ? "picked_up" : "delivered",
              });
              setMessage("Photo saved on this phone.");
            })
          }
        />

        <Button
          title={stop.kind === "laundry_pickup" || stop.kind === "retail_store_pickup" ? "Confirm pickup" : "Confirm delivery"}
          className="mt-3"
          testID="stop-complete"
          onPress={() =>
            void act(async () => {
              await enqueueAction(userId, { type: "stop_status", stopId: stop.id, to: "completed" });
              setMessage("Completion saved. It will send when you have signal.");
            })
          }
        />
        {message ? (
          <Text variant="footnote" className="mt-3 text-ink-2">
            {message}
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
