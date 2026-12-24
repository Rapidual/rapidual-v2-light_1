import { useEffect } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";

/** `/stops/:stopId` opens the same stop screen as `/stop/:id`. */
export default function StopLink() {
  const { stopId } = useLocalSearchParams<{ stopId: string }>();
  const router = useRouter();
  useEffect(() => {
    if (typeof stopId === "string" && stopId.length > 0) {
      router.replace(`/(drive)/stop/${stopId}`);
    }
  }, [stopId, router]);
  return null;
}