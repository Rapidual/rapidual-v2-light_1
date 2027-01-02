import { useState } from "react";
import { Image, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text } from "@rapidual/ui";
import { reportPhotoUrl } from "@/staff/data/reports";
import { useColors } from "@/theme/tokens";

/** Loads only when asked, so a long list doesn't sign a link for every photo. */
export function StaffPhoto({ path, label = "See photo", alt = "Photo the customer sent", bucket }: { path: string; label?: string; alt?: string; bucket?: "feedback-photos" }) {
  const colors = useColors();
  const [state, setState] = useState<"idle" | "loading" | "failed" | { url: string }>("idle");
  const open = async () => {
    setState("loading");
    const url = await reportPhotoUrl(path, bucket);
    setState(url ? { url } : "failed");
  };
  if (typeof state === "object") {
    return (
      <Image
        source={{ uri: state.url }}
        resizeMode="contain"
        accessibilityLabel={alt}
        testID="report-photo"
        onError={() => setState("failed")}
        className="w-full rounded-xl mt-3 bg-navy-600"
        style={{ height: 260 }}
      />
    );
  }
  return (
    <Pressable onPress={() => void open()} disabled={state === "loading"} accessibilityRole="button" accessibilityLabel={state === "loading" ? "Loading photo" : state === "failed" ? "Photo didn't load. Try again" : label} testID="report-photo-open" style={{ minHeight: 44 }} className="flex-row items-center mt-2">
      <Ionicons name="image" size={18} color={colors.primary} />
      <Text variant="body" className="ml-2 text-primary">
        {state === "loading" ? "Loading photo…" : state === "failed" ? "Photo didn't load. Try again" : label}
      </Text>
    </Pressable>
  );
}
