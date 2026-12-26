import { useEffect, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BulkScanSession, type ScanMode } from "@rapidual/driver-offline";
import { Button, Card, Text } from "@rapidual/ui";
import { BagScanner } from "@/components/BagScanner";
import { failure } from "@/haptics";
import { enqueueAction, queue } from "@/offline/runtime";
import { confirmScan } from "@/scanTone";
import { useRoute } from "@/store/route";
import { useSession } from "@/store/session";
import { withPending } from "@/world";

export default function WashHqScreen() {
  const userId = useSession((s) => s.session?.user.id ?? "");
  const world = useRoute((s) => s.world);
  const live = withPending(world, userId ? queue.pending(userId) : []);
  const [mode, setMode] = useState<ScanMode>("intake");
  const expected = useMemo(() => {
    if (mode === "intake") return live.bags.filter((bag) => bag.custody === "picked_up" || bag.custody === "tagged").length || null;
    return live.bags.filter((bag) => bag.custody === "washing").length || null;
  }, [live.bags, mode]);
  const alreadyKey = useMemo(() => {
    const tags =
      mode === "intake"
        ? live.bags.filter((bag) => bag.custody !== "picked_up" && bag.custody !== "tagged").map((bag) => bag.tagId)
        : live.bags.filter((bag) => bag.custody === "ready" || bag.custody === "out_for_delivery" || bag.custody === "delivered").map((bag) => bag.tagId);
    return tags.slice().sort().join("|");
  }, [live.bags, mode]);
  const already = useMemo(() => (alreadyKey ? alreadyKey.split("|") : []), [alreadyKey]);
  const [session, setSession] = useState(() => new BulkScanSession(mode, expected, already));
  const [message, setMessage] = useState<string | null>(null);
  const [count, setCount] = useState(session.count());

  useEffect(() => {
    const fresh = new BulkScanSession(mode, expected, already);
    setSession(fresh);
    setCount(fresh.count());
  }, [mode, expected, already]);

  const reset = (next: ScanMode) => {
    setMode(next);
    setMessage(null);
  };

  const onScan = async (raw: string) => {
    const outcome = session.scan(raw);
    setCount(session.count());
    if (!outcome.ok) {
      if (outcome.reason === "duplicate") setMessage(`Already scanned ${outcome.tag}`);
      if (outcome.reason === "duplicate") failure();
      return;
    }
    confirmScan();
    setMessage(`Saved ${outcome.tag}`);
    if (!userId) return;
    await enqueueAction(userId, mode === "intake" ? { type: "washhq_intake", tag: outcome.tag } : { type: "washhq_handoff", tag: outcome.tag });
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" edges={["top"]}>
      <ScrollView className="flex-1 px-4" contentContainerStyle={{ paddingBottom: 32 }}>
        <Text variant="title1" className="mt-2">
          WashHQ dock
        </Text>
        <Text variant="body" className="mt-1 text-ink-2">
          Scan the trunk without waiting for signal. Each bag is saved on this phone and sent in order.
        </Text>
        <View className="mt-4 flex-row" style={{ gap: 8 }}>
          <Button title="Intake" variant={mode === "intake" ? "primary" : "secondary"} size="md" className="flex-1" onPress={() => reset("intake")} />
          <Button title="Handoff" variant={mode === "handoff" ? "primary" : "secondary"} size="md" className="flex-1" onPress={() => reset("handoff")} />
        </View>
        <Card className="mt-4">
          <Text variant="metric">{count}</Text>
          <Text variant="headline" className="mt-1">
            {expected == null ? "bags scanned" : `of ${expected} expected`}
          </Text>
          {message ? (
            <Text variant="footnote" className="mt-2 text-ink-2">
              {message}
            </Text>
          ) : null}
        </Card>
        <View className="mt-4">
          <BagScanner continuous onScan={(code) => void onScan(code)} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
