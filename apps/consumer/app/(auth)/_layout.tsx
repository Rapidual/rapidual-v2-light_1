import { Stack } from "expo-router";
import { useColors } from "@/theme/tokens";

export default function AuthLayout() {
  const colors = useColors();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.navy900 },
      }}
    />
  );
}
