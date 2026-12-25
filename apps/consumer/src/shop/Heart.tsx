import { AccessibilityInfo, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect } from "react";
import { useTheme } from "@rapidual/ui";
import { failure, tick } from "@/lib/haptics";
import { useFavorites, useShopPlus } from "@/shop/plus";

/** Saves a store or a product. Nothing shows while favorites are off. */
export function Heart({ kind, id, name, onProblem }: { kind: "store" | "product"; id: string; name: string; onProblem?: (message: string | null) => void }) {
  const on = useShopPlus();
  const { colors } = useTheme();
  const status = useFavorites((s) => s.status);
  const liked = useFavorites((s) => (kind === "store" ? s.stores : s.products).includes(id));
  useEffect(() => { if (on && status === "idle") void useFavorites.getState().load(); }, [on, status]);
  if (!on) return null;
  const press = async () => {
    tick();
    onProblem?.(null);
    const problem = await useFavorites.getState().set(kind, id, !liked);
    if (problem) { failure(); onProblem?.(problem); AccessibilityInfo.announceForAccessibility(problem); }
  };
  return (
    <Pressable onPress={() => void press()} accessibilityRole="switch" accessibilityState={{ checked: liked }} accessibilityLabel={`${name} is a favorite`} testID={`heart-${id}`} className="items-center justify-center active:opacity-70" style={{ width: 48, height: 48, marginLeft: "auto" }}>
      <Ionicons name={liked ? "heart" : "heart-outline"} size={26} color={liked ? colors.danger : colors.ink2} />
    </Pressable>
  );
}
