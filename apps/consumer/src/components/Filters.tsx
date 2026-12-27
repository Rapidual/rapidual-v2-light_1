import type { ReactNode } from "react";
import { Pressable, ScrollView } from "react-native";
import { Text, useTheme } from "@rapidual/ui";
import { tick } from "@/lib/haptics";

/** One row of choices that goes sideways, edge to edge. */
export function Filters({ children }: { children: ReactNode }) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }} className="mb-3">{children}</ScrollView>;
}

export function Chip({ label, on, onPress, role, say, testID }: { label: string; on: boolean; onPress: () => void; /** "radio" when picking one drops the others. */ role: "radio" | "switch"; /** When the label alone isn't enough. */ say?: string; testID: string }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={() => { tick(); onPress(); }} accessibilityRole={role} accessibilityState={{ checked: on }} accessibilityLabel={say ?? label} testID={testID} style={{ maxWidth: "100%", minHeight: 44 }} className={`rounded-full px-4 items-center justify-center border active:opacity-80 ${on ? "bg-primary border-primary" : "bg-surface border-line"}`}>
      <Text variant="subhead" style={{ color: on ? colors.onPrimary : colors.ink2, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}
