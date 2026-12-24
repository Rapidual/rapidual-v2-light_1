import { useEffect } from "react";
import { Alert, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Text, useThemeColors } from "@rapidual/ui";
import type { Address } from "@rapidual/shared";
import { PinConfirm } from "@/components/address/PinConfirm";
import { persistAddress } from "@/lib/addresses";
import { useAddressDraft } from "@/store/addressDraft";
import { useGoBack } from "@/hooks/useGoBack";

export default function AddressConfirmScreen() {
  const goBack = useGoBack("/address/search");
  const router = useRouter();
  const colors = useThemeColors();
  const candidate = useAddressDraft((s) => s.candidate);
  const pin = useAddressDraft((s) => s.pin);
  const label = useAddressDraft((s) => s.label);
  const unit = useAddressDraft((s) => s.unit);
  const intent = useAddressDraft((s) => s.intent);
  const setPin = useAddressDraft((s) => s.setPin);
  const setLabel = useAddressDraft((s) => s.setLabel);
  const setUnit = useAddressDraft((s) => s.setUnit);
  const setPendingAddressId = useAddressDraft((s) => s.setPendingAddressId);

  useEffect(() => {
    if (!candidate || !pin) router.replace("/address/search");
  }, [candidate, pin, router]);

  if (!candidate || !pin) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: 20 }}>
        <Text style={{ color: colors.ink, fontSize: 22, fontWeight: "700" }}>Choose a street address first.</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to address search" onPress={() => router.replace("/address/search")} style={{ marginTop: 16, minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: colors.primary, fontWeight: "600" }}>Back to search</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const save = async () => {
    const addr: Address = {
      id: `pending_${Date.now()}`,
      label,
      line1: candidate.line1,
      line2: unit.trim() || undefined,
      city: candidate.city,
      state: candidate.state || "CA",
      zip: candidate.zip,
      lat: pin.lat,
      lng: pin.lng,
      verifiedSource: "mapbox_search",
      geocodedLat: candidate.lat,
      geocodedLng: candidate.lng,
      mapboxId: candidate.mapboxId ?? undefined,
    };
    const saved = await persistAddress(addr);
    if (!saved.ok) {
      Alert.alert("Couldn't save that address", saved.message);
      return;
    }
    setPendingAddressId(saved.id);
    if (intent === "book") router.replace("/schedule");
    else router.replace("/(tabs)");
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={["top", "bottom"]}>
      <PinConfirm
        address={candidate}
        pin={pin}
        label={label}
        unit={unit}
        onPin={setPin}
        onLabel={setLabel}
        onUnit={setUnit}
        onBack={goBack}
        onSave={save}
        onOutOfArea={() => router.push("/address/waitlist")}
      />
    </SafeAreaView>
  );
}
