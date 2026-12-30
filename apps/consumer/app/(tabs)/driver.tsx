import { useEffect } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Skeleton, Text } from "@rapidual/ui";
import { canDrive } from "@/lib/modes";
import { useRoles } from "@/store/roles";

/** The customer-bar Driver tab opens the existing Drive mode. */
export default function DriverTab() {
  const router = useRouter();
  const roles = useRoles((s) => s.roles);
  const restored = useRoles((s) => s.restored);
  const asking = useRoles((s) => s.asking);
  const remember = useRoles((s) => s.remember);

  useEffect(() => {
    // The phone's last answer is enough to open Drive. Don't wait on the server.
    if (!restored) return;
    if (canDrive(roles)) {
      remember("driver");
      router.replace("/(drive)/manifest");
      return;
    }
    // A customer stays here only until the server confirms they still aren't a driver.
    if (asking) return;
    router.replace("/(tabs)");
  }, [asking, remember, restored, roles, router]);

  return (
    <View className="flex-1 items-center justify-center bg-bg" testID="driver-tab">
      <Text variant="body">Opening Drive</Text>
      <Skeleton label="Opening Drive" className="self-stretch mx-6 mt-4" />
    </View>
  );
}
