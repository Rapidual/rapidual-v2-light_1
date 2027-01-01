import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useThemeColors } from "@rapidual/ui";
import { AddressSearch } from "@/components/address/AddressSearch";
import { useAddressDraft } from "@/store/addressDraft";
import { useGoBack } from "@/hooks/useGoBack";

export default function AddressSearchScreen() {
  const goBack = useGoBack("/(tabs)");
  const router = useRouter();
  const colors = useThemeColors();
  const query = useAddressDraft((s) => s.query);
  const setQuery = useAddressDraft((s) => s.setQuery);
  const selectCandidate = useAddressDraft((s) => s.selectCandidate);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "bottom"]}>
      <AddressSearch
        initialQuery={query}
        onBack={goBack}
        onSelect={(candidate) => {
          setQuery(candidate.fullAddress);
          selectCandidate(candidate);
          router.push("/address/confirm");
        }}
      />
    </SafeAreaView>
  );
}
