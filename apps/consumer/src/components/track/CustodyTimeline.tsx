import { View, Pressable } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useLargeText } from "@rapidual/ui";
import type { CustodyPhoto } from "@rapidual/shared";
import type { TrackedOrder } from "@/data/track";
import { whenLabel } from "@rapidual/shared";
import { progressSteps } from "@/lib/liveOrder";
import { useColors } from "@/theme/tokens";

export const BY: Record<CustodyPhoto["capturedBy"], string> = { customer: "You", driver: "Driver", washhq: "WashHQ" };

export function PhotoTile({ url, by }: { url: string; by: string }) {
  const colors = useColors();
  return (
    <View className="mr-2">
      <Image
        source={{ uri: url }}
        style={{ width: 64, height: 64, borderRadius: 12, backgroundColor: colors.navy600 }}
        contentFit="cover"
        accessibilityLabel={`Photo from ${by === "You" ? "you" : by}`}
      />
      <Text variant="caption" className="mt-1">{by}</Text>
    </View>
  );
}

/** Every step, time, and photo comes from a scan or upload on the order. */
export function CustodyTimeline({
  order,
  photo,
  onCapture,
  paymentNeeded,
}: {
  order: TrackedOrder;
  photo: "idle" | "saving" | "failed";
  onCapture: () => void;
  paymentNeeded?: { bagCount: number; statusLine: string; onReceipt: () => void } | null;
}) {
  const colors = useColors();
  const large = useLargeText();
  const steps = progressSteps(order.stage, order.stepTimes);

  return (
    <View>
      {steps.map(({ stage, label, state, at }, idx) => {
        // Delivered is the end, not a step in progress.
        const done = state === "done" || (state === "current" && stage === "delivered");
        const isCurrent = state === "current" && !done;
        const upcoming = state === "todo";
        const isLast = idx === steps.length - 1;
        const photos = order.photos.filter((p) => p.stage === stage);

        return (
          <View key={stage} className="flex-row">
            <View className="items-center mr-4" style={{ width: 22 }}>
              <View
                className={`w-5 h-5 rounded-full items-center justify-center ${
                  done || isCurrent ? "bg-primary" : "bg-navy-600 border border-navy-500"
                }`}
              >
                {done ? (
                  <Ionicons name="checkmark" size={12} color={colors.onPrimary} />
                ) : isCurrent ? (
                  <View className="w-2 h-2 rounded-full bg-on-primary" />
                ) : null}
              </View>
              {!isLast ? (
                <View className={`w-0.5 flex-1 my-1 ${done ? "bg-primary" : "bg-navy-600"}`} />
              ) : null}
            </View>

            <View className="flex-1 pb-6">
              <View className={large ? "" : "flex-row items-baseline justify-between"} accessible accessibilityLabel={[label, at ? whenLabel(at) : isCurrent && stage !== "scheduled" ? "in progress" : upcoming ? "not yet" : "done"].join(", ")}>
                <Text variant="heading" className={`text-base ${large ? "" : "flex-1"} ${upcoming ? "text-ink-faint" : ""}`}>{label}</Text>
                {at ? <Text variant="caption">{whenLabel(at)}</Text> : null}
              </View>
              {paymentNeeded && stage === "at_washhq" ? (
                <Pressable
                  onPress={paymentNeeded.onReceipt}
                  accessibilityRole="link"
                  accessibilityLabel={paymentNeeded.statusLine}
                  hitSlop={10}
                >
                  <Text variant="body" className="mt-1" style={{ color: colors.ink }}>
                    {paymentNeeded.statusLine}
                  </Text>
                </Pressable>
              ) : null}
              {isCurrent && stage !== "scheduled" ? (
                <Text variant="caption" className="mt-0.5 text-primary">In progress now</Text>
              ) : null}

              {photos.length ? (
                <View className="flex-row mt-3">
                  {photos.map((p) => (
                    <PhotoTile key={p.id} url={p.url} by={BY[p.capturedBy]} />
                  ))}
                </View>
              ) : null}

              {isCurrent ? (
                <Pressable
                  onPress={onCapture}
                  disabled={photo === "saving"}
                  accessibilityRole="button"
                  accessibilityLabel={photo === "saving" ? "Uploading" : "Add photo"}
                  testID="track-add-photo"
                  style={{ minHeight: 44 }}
                  className="flex-row items-center self-start mt-3 rounded-xl bg-navy-600 border border-navy-500 px-3 py-2 active:opacity-80"
                >
                  <Ionicons name={photo === "saving" ? "hourglass" : "camera"} size={16} color={colors.orange} />
                  <Text className="text-ink font-medium ml-2 text-sm">
                    {photo === "saving" ? "Uploading…" : "Add photo"}
                  </Text>
                </Pressable>
              ) : null}
              {isCurrent && photo === "failed" ? (
                <Text variant="caption" accessibilityRole="alert" className="mt-2 text-danger">That photo wasn't saved. Try again.</Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
