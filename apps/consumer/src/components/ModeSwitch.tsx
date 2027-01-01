import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { ListGroup, ListRow, useTheme } from "@rapidual/ui";
import { modesFor, type Mode } from "@/lib/modes";
import { useRoles } from "@/store/roles";

/** The other jobs this account has, as the server says. Nothing shows for someone who is only a customer. */
export function ModeSwitch({ current }: { current: Mode }) {
  const router = useRouter();
  const { colors } = useTheme();
  const roles = useRoles((s) => s.roles);
  const remember = useRoles((s) => s.remember);
  const others = modesFor(roles).filter((m) => m.mode !== current);
  if (others.length === 0) return null;
  return (
    <ListGroup testID="mode-switch">
      {others.map((m) => (
        <ListRow
          key={m.mode}
          testID={`mode-${m.mode}`}
          title={m.title}
          detail={m.detail}
          label={`Switch to ${m.title}`}
          hint={m.detail}
          icon={<View className="w-10 h-10 rounded-full bg-primary items-center justify-center"><Ionicons name={m.icon} size={20} color={colors.onPrimary} /></View>}
          trailing={<Ionicons name="swap-horizontal" size={20} color={colors.ink2} />}
          onPress={() => {
            remember(m.mode);
            router.replace(m.home);
          }}
        />
      ))}
    </ListGroup>
  );
}
