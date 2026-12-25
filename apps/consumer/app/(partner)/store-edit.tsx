import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { timeLabel, weekdayName, type StoreDay } from "@rapidual/shared";
import { Button, Input, Screen, SwitchRow, Text, useLargeText, useTheme } from "@rapidual/ui";
import { AddressSearch } from "@/components/address/AddressSearch";
import { ShopHeader } from "@/components/shop/ShopParts";
import { CATEGORY } from "@/data/shop";
import { useGoBack } from "@/hooks/useGoBack";
import { phoneDigits } from "@/lib/driverApplication";
import { saveStore } from "@/partner/data";
import { Pills, Problem } from "@/partner/parts";
import { usePartner } from "@/partner/store";
import { outcome } from "@/lib/haptics";

const DAYS = [1, 2, 3, 4, 5, 6, 0];
const clock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const minutesOf = (time: string): number => { const [h = 0, m = 0] = time.split(":").map(Number); return h * 60 + m; };

/** Half an hour at a time. VoiceOver reads it as one control that goes up and down. */
function TimeStep({ value, min, max, label, onChange, testID }: { value: string; min: number; max: number; label: string; onChange: (time: string) => void; testID: string }) {
  const { colors } = useTheme();
  const at = minutesOf(value);
  const go = (by: number) => { const next = at + by; if (next >= min && next <= max) onChange(clock(next)); };
  const end = (by: number, icon: "remove" | "add") => (
    <Pressable onPress={() => go(by)} disabled={by < 0 ? at + by < min : at + by > max} accessibilityRole="button" accessibilityLabel={by < 0 ? "Earlier" : "Later"} testID={`${testID}-${by < 0 ? "earlier" : "later"}`} className="items-center justify-center rounded-full bg-surface-2" style={{ width: 44, height: 44, opacity: (by < 0 ? at + by < min : at + by > max) ? 0.4 : 1 }}>
      <Ionicons name={icon} size={20} color={colors.ink} />
    </Pressable>
  );
  return (
    <View
      accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ text: timeLabel(value) }} accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => go(e.nativeEvent.actionName === "increment" ? 30 : -30)} testID={testID} className="flex-row items-center" style={{ gap: 2 }}
    >
      {end(-30, "remove")}
      <Text variant="headline" className="text-center" style={{ minWidth: 78 }}>{timeLabel(value)}</Text>
      {end(30, "add")}
    </View>
  );
}

/** Add a store, or change one. */
export default function StoreEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const goBack = useGoBack("/(partner)/my-store");
  const large = useLargeText();
  const partner = usePartner((s) => s.partner);
  const load = usePartner((s) => s.load);
  const store = partner?.stores.find((s) => s.id === id);
  const first = (partner?.stores.length ?? 0) === 0;
  const [name, setName] = useState(store?.name ?? (first ? partner?.name ?? "" : ""));
  const [category, setCategory] = useState(store?.category ?? "gifts");
  const [about, setAbout] = useState(store?.about ?? "");
  const [phone, setPhone] = useState(store?.phone ?? "");
  const [place, setPlace] = useState(store ? { line1: store.line1, city: store.city, zip: store.zip, lat: store.lat, lng: store.lng } : null);
  const [hours, setHours] = useState<StoreDay[]>(store?.hours ?? [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "10:00", closes: "18:00" })));
  const [finding, setFinding] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (finding) {
    return <Screen><AddressSearch title="Where is your store?" initialQuery={place?.line1 ?? ""} onBack={() => setFinding(false)} onSelect={(c) => { setPlace({ line1: c.line1, city: c.city, zip: c.zip, lat: c.lat, lng: c.lng }); setFinding(false); }} /></Screen>;
  }
  const digits = phoneDigits(phone);
  const badName = name.trim().length < 2, badPhone = phone.trim() !== "" && !digits;
  const setDay = (weekday: number, next: StoreDay | null) => setHours((all) => [...all.filter((h) => h.weekday !== weekday), ...(next ? [next] : [])]);
  // A new day starts with the hours of the day set last, since most days are the same.
  const usual = hours[hours.length - 1];
  const save = async () => {
    setTried(true);
    setError(null);
    if (badName || badPhone || !place || hours.length === 0) return;
    setBusy(true);
    const problem = outcome(await saveStore(id ?? null, { name: name.trim(), category, about: about.trim(), phone: digits ?? "", ...place, hours }));
    if (!problem) await load();
    setBusy(false);
    if (problem) setError(problem);
    else goBack();
  };
  const moves = store?.status === "live" && (name.trim() !== store.name || place?.line1 !== store.line1 || place?.zip !== store.zip);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen scroll>
        <ShopHeader title={store ? "Change your store" : "Add your store"} onBack={goBack} />
        <View testID="store-edit-screen">
          <Input label="Store name" value={name} onChangeText={setName} maxLength={80} autoCapitalize="words" error={tried && badName ? "Enter your store's name" : undefined} testID="store-name" />
          <Text variant="label" className="mb-2">What do you sell?</Text>
          <Pills label="What do you sell?" options={Object.entries(CATEGORY).map(([key, label]) => ({ key, label }))} selected={category} onSelect={setCategory} testID="store-kind" className="mb-5" />
          <Text variant="label" className="mb-2">Address</Text>
          {place ? <Text variant="headline" className="mb-2" testID="store-place">{`${place.line1}, ${place.city} ${place.zip}`}</Text> : null}
          <Button title={place ? "Change address" : "Find your address"} variant="secondary" onPress={() => setFinding(true)} testID="store-find-address" />
          {tried && !place ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert">Add your address</Text> : null}
          <Input className="mt-5" label="Store phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={20} error={tried && badPhone ? "Enter all 10 digits" : undefined} testID="store-phone" />
          <Input label="About your store (optional)" value={about} onChangeText={setAbout} maxLength={500} multiline testID="store-about" />
          <Text variant="title2" accessibilityRole="header" className="mt-3">Hours</Text>
          {DAYS.map((d) => {
            const at = hours.find((h) => h.weekday === d);
            return (
              <View key={d} className="border-b border-line py-1">
                <SwitchRow on={Boolean(at)} label={weekdayName(d)} detail={at ? undefined : "Closed"} onPress={() => setDay(d, at ? null : { weekday: d, opens: usual?.opens ?? "10:00", closes: usual?.closes ?? "18:00" })} testID={`day-${d}`} />
                {at ? (
                  <View className={large ? "mb-3" : "flex-row flex-wrap items-center justify-between mb-3"} style={{ gap: 8 }}>
                    <TimeStep label={`${weekdayName(d)} opens`} value={at.opens} min={0} max={minutesOf(at.closes) - 30} onChange={(opens) => setDay(d, { ...at, opens })} testID={`opens-${d}`} />
                    <TimeStep label={`${weekdayName(d)} closes`} value={at.closes} min={minutesOf(at.opens) + 30} max={1440} onChange={(closes) => setDay(d, { ...at, closes })} testID={`closes-${d}`} />
                  </View>
                ) : null}
              </View>
            );
          })}
          {tried && hours.length === 0 ? <Text variant="footnote" className="text-danger mt-2" accessibilityRole="alert">Pick at least one day</Text> : null}
          {moves ? <Text variant="body" className="mt-5" testID="store-recheck">A new name or address means we check your store again. It's hidden from shoppers until then.</Text> : null}
          <View className="mt-5"><Problem message={error} testID="store-save-error" /></View>
          <Button title="Save" loading={busy} onPress={() => void save()} testID="store-save" />
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}
