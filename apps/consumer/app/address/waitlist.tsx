import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useThemeColors } from "@rapidual/ui";
import { WaitlistForm } from "@/components/address/WaitlistForm";
import { useSession } from "@/store/session";
import { useAddressDraft } from "@/store/addressDraft";
import { useGoBack } from "@/hooks/useGoBack";

export default function WaitlistScreen() {
  const goBack = useGoBack("/address/search");
  const router = useRouter();
  const colors = useThemeColors();
  const email = useSession((s) => s.user?.email ?? "");
  const candidate = useAddressDraft((s) => s.candidate);
  const pin = useAddressDraft((s) => s.pin);
  const intent = useAddressDraft((s) => s.intent);
  const zip = candidate?.zip ?? "";

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "bottom"]}>
      <WaitlistForm
        zip={zip}
        addressLine={candidate ? `${candidate.line1}, ${candidate.city}` : null}
        lat={pin?.lat ?? null}
        lng={pin?.lng ?? null}
        initialEmail={email}
        onBack={goBack}
        onDifferent={() => router.replace("/address/search")}
        onDone={() => router.replace(intent === "book" ? "/schedule" : "/(tabs)")}
      />
    </SafeAreaView>
  );
}
