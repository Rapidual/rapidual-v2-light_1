import type { ReactNode } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, space } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";

/** One heading style for Home sections. */
export function SectionHeader({
  title,
  icon,
  trailing,
}: {
  title: string;
  icon?: keyof typeof Ionicons.glyphMap;
  trailing?: ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", marginBottom: space[3] }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexGrow: 1, flexShrink: 1, flexBasis: 180, marginRight: space[2] }}>
        {icon ? <Ionicons name={icon} size={18} color={colors.primary} style={{ marginRight: space[2] }} /> : null}
        <Text variant="heading" style={{ flexShrink: 1 }}>{title}</Text>
      </View>
      {trailing}
    </View>
  );
}
