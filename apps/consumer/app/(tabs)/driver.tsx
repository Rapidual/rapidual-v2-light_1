import { useEffect } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { Skeleton } from "@rapidual/ui";
import { canDrive } from "@/lib/modes";
import { useRoles } from "@/store/roles";

/** The customer-bar Driver tab opens the existing Drive mode. */
export default function DriverTab() {
  const router = useRouter();
  const roles = useRoles((s) => s.roles);
  const asking = useRoles((s) => s.asking);
  const remember = useRoles((s) => s.remember);

  useEffect(() => {
    if (asking) return;
    if (canDrive(roles)) {
      remember("driver");
      router.replace("/(drive)/manifest");
      return;
    }
    router.replace("/(tabs)");
  }, [asking, remember, roles, router]);

  return (
    <View className="flex-1 items-center justify-center bg-bg" testID="driver-tab">
      <Skeleton label="Loading" className="self-stretch mx-6" />
    </View>
  );
}
