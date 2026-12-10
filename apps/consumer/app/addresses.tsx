import { useEffect, useState } from "react";
import { View, Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Button, Input, Screen, Text } from "@rapidual/ui";
import type { Address } from "@rapidual/shared";
import { colors } from "@/theme/tokens";
import { fetchAddresses, persistAddress } from "@/lib/addresses";
import { useUserLocation } from "@/hooks/useUserLocation";
import { matchRoutes } from "@rapidual/logistics-engine";
import { OC_ROUTES } from "@/mock/routes";
import { isLive } from "@/lib/live";
import { useBooking } from "@/store/booking";
import { addressInArea } from "@/components/booking/model";

/**
 * The existing typed-address form. Street search and the map pin live in a
 * separate address flow; this screen does not add a second one.
 */
export default function Addresses() {
  const router = useRouter();
  const { coords, granted } = useUserLocation();
  const refresh = useBooking((s) => s.refresh);
  const [rows, setRows] = useState<Address[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("Home");
  const [line1, setLine1] = useState("");
  const [city, setCity] = useState("");
  const [zip, setZip] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setFailed(false);
    const next = await fetchAddresses();
    if (next === null) {
      setFailed(true);
      setRows(null);
      return;
    }
    setRows(next);
  };

  useEffect(() => { void load(); }, []);

  const save = async () => {
    if (!line1 || !city || !zip) {
      setError("Enter a street, city, and ZIP.");
      return;
    }
    if (granted !== true) {
      setError("Turn on location so this address can be placed. Street search isn't in this build.");
      return;
    }
    setSaving(true);
    setError(null);
    const matched = matchRoutes(coords, OC_ROUTES, 100)[0]?.route;
    const addr: Address = {
      id: `addr_${Date.now().toString(36)}`,
      label: label || "Home",
      line1,
      city,
      state: "CA",
      zip,
      lat: coords.lat,
      lng: coords.lng,
      routeId: matched?.id,
    };
    const live = await isLive();
    const savedId = await persistAddress(addr);
    if (live && !savedId) {
      setError("Couldn't save that address. Check the street, city, and ZIP, then try again.");
      setSaving(false);
      return;
    }
    setSaving(false);
    setAdding(false);
    setLine1("");
    setCity("");
    setZip("");
    await load();
    await refresh();
  };

  return (
    <Screen scroll>
      <View className="flex-row items-center pt-2 mb-4">
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          testID="nav-back"
          hitSlop={12}
          className="mr-3"
        >
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
        <Text variant="title">Pickup address</Text>
      </View>
      {failed ? (
        <View accessibilityRole="alert">
          <Text variant="headline" className="text-danger">Couldn't load your addresses</Text>
          <Text variant="footnote" className="mt-1">Check your connection and try again.</Text>
          <Button title="Try again" className="mt-4" testID="addresses-retry" accessibilityLabel="Try again" onPress={() => void load()} />
        </View>
      ) : null}
      {(rows ?? []).map((item) => (
        <View key={item.id} className="mb-3 p-4 rounded-2xl border border-line bg-surface">
          <Text variant="headline">{item.label} · {item.line1}</Text>
          <Text variant="footnote">{item.city}, {item.state} {item.zip}</Text>
          <Text variant="eyebrow" className="mt-1 text-primary">{addressInArea(item) ? "In service area" : "Outside service area"}</Text>
        </View>
      ))}
      {rows && rows.length === 0 && !adding ? (
        <Text variant="body" className="mb-4">No saved addresses yet.</Text>
      ) : null}
      {adding ? (
        <View>
          <View className="flex-row gap-2 mb-4">
            {["Home", "Work", "Other"].map((item) => (
              <Pressable
                key={item}
                onPress={() => setLabel(item)}
                accessibilityRole="button"
                accessibilityState={{ selected: label === item }}
                accessibilityLabel={item}
                testID={`address-label-${item.toLowerCase()}`}
                className={`px-4 rounded-full ${label === item ? "bg-primary" : "bg-surface-2"}`}
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <Text className={label === item ? "text-on-primary font-semibold" : "text-ink font-semibold"}>{item}</Text>
              </Pressable>
            ))}
          </View>
          <Input label="Street" value={line1} onChangeText={setLine1} testID="address-street" accessibilityLabel="Street address" />
          <Input label="City" value={city} onChangeText={setCity} testID="address-city" accessibilityLabel="City" />
          <Input label="ZIP" value={zip} onChangeText={setZip} keyboardType="number-pad" testID="address-zip" accessibilityLabel="ZIP code" />
          {error ? <Text variant="footnote" className="text-danger mb-3" accessibilityRole="alert">{error}</Text> : null}
          <Button title="Save address" loading={saving} testID="address-save" accessibilityLabel="Save address" onPress={() => void save()} />
          <Button title="Cancel" variant="ghost" className="mt-2" testID="address-cancel" accessibilityLabel="Cancel" onPress={() => setAdding(false)} />
        </View>
      ) : (
        <Button title="Add an address" testID="address-add" accessibilityLabel="Add an address" onPress={() => setAdding(true)} />
      )}
    </Screen>
  );
}
