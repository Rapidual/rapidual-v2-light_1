import type { ComponentProps } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { EmptyState, Skeleton } from "@rapidual/ui";
import { useOnline, useOnReconnect, useTryAgain } from "@/store/online";
import { useColors } from "@/theme/tokens";

/** The loading and error states every list on the app shares. */
export function LoadState({
  status,
  what,
  onRetry,
  testID,
  shape,
  rows,
}: {
  status: "loading" | "error";
  /** Plural noun, as in "your orders". */
  what: string;
  onRetry: () => void;
  testID: string;
  /** What's coming, so the page doesn't jump when it arrives. */
  shape?: ComponentProps<typeof Skeleton>["shape"];
  rows?: number;
}) {
  const colors = useColors();
  const online = useOnline((s) => s.online);
  useOnReconnect(() => { if (status === "error") onRetry(); });
  useTryAgain(status === "error", onRetry);
  if (status === "loading") {
    return <Skeleton testID={`${testID}-loading`} label={`Loading ${what}`} shape={shape} rows={rows} />;
  }
  return (
    <EmptyState
      testID={`${testID}-error`}
      tone="problem"
      icon={<Ionicons name="cloud-offline-outline" size={32} color={colors.ink3} />}
      title={`Couldn't load ${what}`}
      body={online ? "We can't reach Rapidual right now. It'll load by itself when we can." : "Check your connection. It'll load by itself when you're back."}
      action={{ label: "Try again", onPress: onRetry, testID: `${testID}-retry` }}
    />
  );
}
