import { useNavigation, useRouter } from "expo-router";
import { useEffect } from "react";
import { SUPPORT_PHONE } from "@rapidual/shared";
import { DeleteAccountFlow } from "@rapidual/ui";
import { callSupport } from "@/components/SupportCall";
import { deleteAccount } from "@/data/repo";
import { loadActiveDeletion } from "@/lib/deletionPreview";
import { clearLocalAccountData } from "@/lib/wipeAccount";

export default function DeleteAccount() {
  const router = useRouter();
  const navigation = useNavigation();

  useEffect(() => {
    return navigation.addListener("beforeRemove", (event) => {
      if ((globalThis as { __deleteAccountLoading?: boolean }).__deleteAccountLoading) {
        event.preventDefault();
      }
    });
  }, [navigation]);

  return (
    <DeleteAccountFlow
      appearance="dark"
      loadActive={loadActiveDeletion}
      submit={deleteAccount}
      clearLocal={clearLocalAccountData}
      onPhase={(phase) => {
        (globalThis as { __deleteAccountLoading?: boolean }).__deleteAccountLoading = phase === "loading";
        navigation.setOptions({ gestureEnabled: phase !== "loading" });
      }}
      onTrack={(orderId) => router.push({ pathname: "/track", params: { id: orderId } })}
      onBackToAccount={() => router.back()}
      onDone={() => router.replace("/(auth)/welcome")}
      onContactSupport={callSupport}
      supportPhone={SUPPORT_PHONE}
    />
  );
}
