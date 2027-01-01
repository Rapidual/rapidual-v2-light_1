import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { OrderStage } from "@rapidual/shared";
import { Text, useTheme } from "@rapidual/ui";
import { BY, PhotoTile } from "@/components/track/CustodyTimeline";
import type { TrackedOrder } from "@/data/track";
import type { Line, StepKey } from "./data";
import { Timeline } from "./Timeline";

const STEP: Record<OrderStage, StepKey> = { scheduled: "booked", driver_enroute_pickup: "pickup_way", picked_up: "picked_up", at_washhq: "at_washhq", washing: "at_washhq", folding: "at_washhq", quality_check: "at_washhq", driver_enroute_delivery: "return_way", delivered: "delivered" };

/** The timeline on a laundry order: each step's photos beneath it, the bill at WashHQ, and a place to add a photo of their own. */
export function LaundryTimeline({ line, order, photo, onCapture, bill }: { line: Line; order: TrackedOrder; photo: "idle" | "saving" | "failed"; onCapture: () => void; bill: { words: string; onPress: () => void } | null }) {
  const { colors } = useTheme();
  const now = line.steps.find((s) => s.state === "now")?.key ?? null;
  const under: Partial<Record<StepKey, ReactNode>> = {};
  for (const { key } of line.steps) {
    const photos = order.photos.filter((p) => STEP[p.stage] === key), pay = key === "at_washhq" ? bill : null, add = key === now;
    if (photos.length === 0 && !pay && !add) continue;
    under[key] = (
      <View>
        {pay ? <Pressable onPress={pay.onPress} accessibilityRole="link" style={{ minHeight: 44, justifyContent: "center" }}><Text variant="body" className="text-primary">{pay.words}</Text></Pressable> : null}
        {photos.length > 0 ? <View className="flex-row flex-wrap mt-3" style={{ rowGap: 8 }}>{photos.map((p) => <PhotoTile key={p.id} url={p.url} by={BY[p.capturedBy]} />)}</View> : null}
        {add ? (
          <Pressable onPress={onCapture} disabled={photo === "saving"} accessibilityRole="button" accessibilityLabel={photo === "saving" ? "Uploading" : "Add photo"} testID="track-add-photo" style={{ minHeight: 44 }} className="flex-row items-center self-start mt-2 active:opacity-70">
            <Ionicons name={photo === "saving" ? "hourglass" : "camera"} size={18} color={colors.primary} />
            <Text variant="body" className="ml-2 text-primary">{photo === "saving" ? "Uploading…" : "Add a photo"}</Text>
          </Pressable>
        ) : null}
        {add && photo === "failed" ? <Text variant="body" accessibilityRole="alert" className="text-danger">That photo wasn't saved. Try again.</Text> : null}
      </View>
    );
  }
  return <Timeline line={line} under={under} />;
}
