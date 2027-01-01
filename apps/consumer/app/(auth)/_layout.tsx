import { EDGE_BACK } from "@/lib/swipeBack";
import { Stack } from "expo-router";
import { useColors } from "@/theme/tokens";

export default function AuthLayout() {
  const colors = useColors();
  return (
    <Stack
      screenOptions={{
        ...EDGE_BACK,
        headerShown: false,
        contentStyle: { backgroundColor: colors.navy900 },
      }}
    />
  );
}
