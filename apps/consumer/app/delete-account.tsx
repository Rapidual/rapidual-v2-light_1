import { useNavigation, useRouter } from "expo-router";
import { useEffect } from "react";
import { SUPPORT_PHONE } from "@rapidual/shared";
import { DeleteAccountFlow, useTheme } from "@rapidual/ui";
import { callSupport } from "@/components/SupportCall";
import { deleteAccount } from "@/data/repo";
import { confirmAppleForDeletion } from "@/lib/auth";
import { loadActiveDeletion, loadEndsWithAccount } from "@/lib/deletionPreview";
import { clearLocalAccountData } from "@/lib/wipeAccount";
import { useGoBack } from "@/hooks/useGoBack";

async function submit() {
  const apple = await confirmAppleForDeletion();
  if (apple.status === "canceled") return { ok: false, code: "apple_canceled", nothingDeleted: true };
  return deleteAccount(apple.status === "confirmed" ? apple.code : undefined);
}

export default function DeleteAccount() {
  const goBack = useGoBack("/(tabs)/profile");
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
      appearance={useTheme().scheme}
      loadActive={loadActiveDeletion}
      loadEnds={loadEndsWithAccount}
      submit={submit}
      clearLocal={clearLocalAccountData}
      onPhase={(phase) => {
        (globalThis as { __deleteAccountLoading?: boolean }).__deleteAccountLoading = phase === "loading";
        navigation.setOptions({ gestureEnabled: phase !== "loading" });
      }}
      onTrack={(orderId) => router.push({ pathname: "/track", params: { id: orderId } })}
      onBackToAccount={goBack}
      onDone={() => router.replace("/(auth)/welcome")}
      onContactSupport={callSupport}
      supportPhone={SUPPORT_PHONE}
    />
  );
}
