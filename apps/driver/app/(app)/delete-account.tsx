import { useEffect } from "react";
import { Linking } from "react-native";
import { useNavigation, useRouter } from "expo-router";
import { SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import { DeleteAccountFlow } from "@rapidual/ui";
import { clearLocalAccountData } from "@/lib/wipeAccount";
import { deleteAccount, loadActiveDeletion } from "@/lib/deletionPreview";

export default function DeleteAccount() {
  const router = useRouter();
  const navigation = useNavigation();

  useEffect(() => {
    return navigation.addListener("beforeRemove", (event) => {
      if ((globalThis as { __driverDeleteLoading?: boolean }).__driverDeleteLoading) {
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
        (globalThis as { __driverDeleteLoading?: boolean }).__driverDeleteLoading = phase === "loading";
        navigation.setOptions({ gestureEnabled: phase !== "loading" });
      }}
      onTrack={(orderId) => router.push({ pathname: "/(app)/track", params: { id: orderId } })}
      onBackToAccount={() => router.back()}
      onDone={() => router.replace("/(auth)/login")}
      onContactSupport={() => { Linking.openURL(SUPPORT_TEL_URL).catch(() => undefined); }}
      supportPhone={SUPPORT_PHONE}
    />
  );
}
