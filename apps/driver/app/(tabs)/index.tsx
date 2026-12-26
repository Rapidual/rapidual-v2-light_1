import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Button, Card, EmptyState, Skeleton, Text } from "@rapidual/ui";
import { NavHandoff } from "@/components/NavHandoff";
import { queue } from "@/offline/runtime";
import { useSyncStatus } from "@/offline/useSyncStatus";
import { useRoute } from "@/store/route";
import { useSession } from "@/store/session";
import { kindLabel, withPending } from "@/world";

export default function RouteScreen() {
  const router = useRouter();
  const userId = useSession((s) => s.session?.user.id ?? "");
  const { world, driverName, isDriver, ready, error, fromCache, hydrate, washHq } = useRoute();
  useSyncStatus();
  const live = withPending(world, userId ? queue.pending(userId) : []);
  const open = live.stops.filter((stop) => stop.status !== "completed" && stop.status !== "exception");

  if (!ready) {
    return (
      <SafeAreaView className="flex-1 bg-bg px-4 pt-4">
        <Skeleton label="Loading today's route" />
      </SafeAreaView>
    );
  }

  if (!isDriver) {
    return (
      <SafeAreaView className="flex-1 bg-bg px-4 pt-6">
        <EmptyState
          title="This account isn't a driver"
          body="Ask dispatch to turn on Drive for this email, then sign in again."
          action={{ label: "Check again", onPress: () => void hydrate(userId) }}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]}>
      <ScrollView className="flex-1 px-4" contentContainerStyle={{ paddingBottom: 32 }}>
        <Text variant="title1" className="mt-2">
          Today's route
        </Text>
        <Text variant="footnote" className="mt-1 text-ink-2">
          {driverName}
          {fromCache ? " · last saved view" : ""}
        </Text>
        {error ? (
          <Text variant="footnote" className="mt-2 text-ink-2">
            {error}
          </Text>
        ) : null}
        <Button title="Refresh route" variant="secondary" size="md" className="mt-3" onPress={() => void hydrate(userId)} />

        {washHq ? (
          <Card className="mt-4">
            <Text variant="headline">WashHQ · Irvine 92614</Text>
            <Text variant="footnote" className="mt-1 text-ink-2">
              {washHq.addressLine || "Irvine, CA 92614"}
            </Text>
            <View className="mt-3">
              <NavHandoff
                place={{
                  lat: washHq.placeholder ? null : washHq.lat,
                  lng: washHq.placeholder ? null : washHq.lng,
                  address: washHq.addressLine || "Irvine, CA 92614",
                }}
              />
            </View>
          </Card>
        ) : (
          <Card className="mt-4">
            <Text variant="headline">WashHQ · Irvine 92614</Text>
            <Text variant="footnote" className="mt-1 text-ink-2">
              The depot pin isn't on this phone yet. You can still open directions to Irvine 92614.
            </Text>
            <View className="mt-3">
              <NavHandoff place={{ lat: null, lng: null, address: "Irvine, CA 92614" }} />
            </View>
          </Card>
        )}

        {live.stops.length === 0 ? (
          <EmptyState
            className="mt-6"
            title="No stops assigned today"
            body="When dispatch puts a stop on you, it shows up here."
            action={{ label: "Refresh route", onPress: () => void hydrate(userId) }}
          />
        ) : (
          <View className="mt-4" style={{ gap: 10 }}>
            {live.stops.map((stop, index) => (
              <Pressable key={stop.id} onPress={() => router.push(`/stop/${stop.id}`)} testID={`stop-${stop.id}`}>
                <Card>
                  <Text variant="caption" className="text-ink-3">
                    Stop {index + 1} · {kindLabel(stop.kind)}
                  </Text>
                  <Text variant="headline" className="mt-1">
                    {stop.customerName}
                  </Text>
                  <Text variant="body" className="mt-1 text-ink-2">
                    {stop.address}
                  </Text>
                  <Text variant="footnote" className="mt-2">
                    {stop.status === "completed" ? "Done" : stop.status === "exception" ? "Problem recorded" : stop.status === "enroute" ? "In progress" : "Up next"}
                    {open[0]?.id === stop.id ? " · current" : ""}
                  </Text>
                </Card>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
