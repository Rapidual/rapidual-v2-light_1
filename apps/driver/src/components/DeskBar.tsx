import { View, Pressable } from "react-native";
import { useRouter } from "expo-router";
import { Text } from "@rapidual/ui";
import { useOps, type Desk } from "@/store/manifest";

const DEST: Record<Desk, "/(app)/manifest" | "/(app)/washhq" | "/(app)/dispatch"> = {
  driver: "/(app)/manifest",
  washhq: "/(app)/washhq",
  admin: "/(app)/dispatch",
};

/**
 * One ops app, three desks. Without Supabase the switcher is the demo.
 * Signed in, only the roles on the profile are shown.
 */
export function DeskBar({ current }: { current: Desk }) {
  const router = useRouter();
  const live = useOps((s) => s.live);
  const roles = useOps((s) => s.roles);
  const setDesk = useOps((s) => s.setDesk);

  const items: { id: Desk; label: string }[] = [];
  if (!live || roles.driver) items.push({ id: "driver", label: "Route" });
  if (!live || roles.washhq) items.push({ id: "washhq", label: "WashHQ" });
  if (!live || roles.admin) items.push({ id: "admin", label: "Assign" });
  if (items.length < 2) return null;

  return (
    <View className="flex-row bg-surface rounded-full p-1 mb-4 border border-line">
      {items.map((item) => {
        const on = item.id === current;
        return (
          <Pressable
            key={item.id}
            testID={`desk-${item.id}`}
            onPress={() => {
              setDesk(item.id);
              if (item.id !== current) router.push(DEST[item.id]);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={item.label}
            testID={`desk-${item.id}`}
            className={`flex-1 items-center justify-center rounded-full ${on ? "bg-primary" : ""}`}
            style={{ minHeight: 56 }}
          >
            <Text className={`text-sm font-semibold ${on ? "text-on-primary" : "text-ink-2"}`}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
