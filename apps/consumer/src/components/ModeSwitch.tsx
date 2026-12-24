import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Text, useTheme } from "@rapidual/ui";
import { modesFor, type Mode } from "@/lib/modes";
import { useRoles } from "@/store/roles";

/** The other jobs this account has. Nothing shows for someone who is only a customer. */
export function ModeSwitch({ current }: { current: Mode }) {
  const router = useRouter();
  const { colors } = useTheme();
  const roles = useRoles((s) => s.roles);
  const remember = useRoles((s) => s.remember);
  const others = modesFor(roles).filter((m) => m.mode !== current);
  if (others.length === 0) return null;
  return (
    <View testID="mode-switch" className="rounded-2xl bg-surface border border-line overflow-hidden">
      {others.map((m, i) => (
        <Pressable
          key={m.mode}
          testID={`mode-${m.mode}`}
          accessibilityRole="button"
          accessibilityLabel={`Switch to ${m.title}`}
          accessibilityHint={m.detail}
          onPress={() => {
            remember(m.mode);
            router.replace(m.home);
          }}
          style={{ minHeight: 60 }}
          className={`flex-row items-center px-4 py-3 active:opacity-80 ${i > 0 ? "border-t border-line" : ""}`}
        >
          <View className="w-10 h-10 rounded-full bg-primary items-center justify-center">
            <Ionicons name={m.icon} size={20} color={colors.onPrimary} />
          </View>
          <View className="flex-1 ml-3">
            <Text variant="headline">{m.title}</Text>
            <Text variant="caption">{m.detail}</Text>
          </View>
          <Ionicons name="swap-horizontal" size={20} color={colors.ink2} />
        </Pressable>
      ))}
    </View>
  );
}
