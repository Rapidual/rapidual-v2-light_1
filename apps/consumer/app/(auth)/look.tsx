import { useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { SERVICE_HOURS, normalizeZip, serviceAreaCity, serviceAreaCityList } from "@rapidual/shared";
import { Button, Card, Input, Screen, Stepper, Text, useTheme } from "@rapidual/ui";
import { bagTierPrice, currency } from "@rapidual/utils";
import { BrandLockup } from "@/components/BrandMark";
import { SupportCall } from "@/components/SupportCall";
import { useGoBack } from "@/hooks/useGoBack";

/** Prices, where we go, and when, before anyone makes an account. Nothing typed here is sent or kept. */
export default function Look() {
  const router = useRouter();
  const goBack = useGoBack("/(auth)/welcome");
  const { colors } = useTheme();
  const [bags, setBags] = useState(2), [typed, setTyped] = useState(""), [asked, setAsked] = useState<string | null>(null);
  const zip = asked === null ? null : normalizeZip(asked), city = zip ? serviceAreaCity(zip) : undefined;
  // The number keys have no Done, and they cover the button. Five digits is a whole ZIP, so it answers by itself.
  const type = (v: string) => { const whole = normalizeZip(v) !== null; setTyped(v); setAsked(whole ? v : null); if (whole) Keyboard.dismiss(); };
  const each = bagTierPrice(bags);
  return (
    <Screen scroll>
      <View className="pt-2 mb-3"><BrandLockup size={32} /></View>
      <View className="flex-row items-center mb-4">
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" hitSlop={12} className="mr-3"><Ionicons name="chevron-back" size={26} color={colors.ink} /></Pressable>
        <Text variant="title" accessibilityRole="header" className="flex-1">Prices and pickup area</Text>
      </View>
      <View testID="look-screen">
        <Card elevated className="mb-4">
          <Text variant="title2" accessibilityRole="header">What it costs</Text>
          <Text variant="body" className="mt-1 mb-4">Washed, dried, folded, and brought back. No subscription.</Text>
          <Stepper value={bags} min={1} max={10} onChange={setBags} label="Bags" testID="look-bags" />
          <Text variant="title" className="mt-4" testID="look-total">{currency(each * bags)}</Text>
          <Text variant="footnote" className="mt-1">{`${currency(each)} a bag for ${bags} ${bags === 1 ? "bag" : "bags"}. You pay after we count them.`}</Text>
        </Card>
        <Card elevated className="mb-4">
          <Text variant="title2" accessibilityRole="header">Do we come to you?</Text>
          <Text variant="body" className="mt-1 mb-4">{`We pick up in ${serviceAreaCityList()}, in Orange County, California.`}</Text>
          <Input label="ZIP code" value={typed} onChangeText={type} keyboardType="number-pad" maxLength={5} testID="look-zip" onSubmitEditing={() => setAsked(typed)} />
          <Button title="Check" variant="secondary" disabled={typed.trim() === ""} onPress={() => setAsked(typed)} testID="look-check" />
          {asked !== null ? (
            <Text variant="body" className={`mt-3 ${zip ? "" : "text-danger"}`} accessibilityRole="alert" testID="look-answer">
              {!zip ? "Enter a 5-digit ZIP." : city ? `Yes. We pick up in ${zip}, ${city}.` : `Not in ${zip} yet. Make an account and we'll tell you when we get there.`}
            </Text>
          ) : null}
        </Card>
        <Card elevated className="mb-4">
          <Text variant="title2" accessibilityRole="header">When</Text>
          <Text variant="body" className="mt-1">{`${SERVICE_HOURS}. Your bags come back the next weekday, so Friday's come back Monday.`}</Text>
        </Card>
        <Button title="Create account" onPress={() => router.replace("/(auth)/signup")} testID="look-signup" />
        <SupportCall lead="Questions?" testID="look-support" />
      </View>
    </Screen>
  );
}
