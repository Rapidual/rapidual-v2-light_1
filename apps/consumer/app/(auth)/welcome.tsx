import { useWindowDimensions, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Screen, Text, Button, Badge, Divider, useTheme } from "@rapidual/ui";
import { bagTierPrice, currency } from "@rapidual/utils";
import { BrandLockup } from "@/components/BrandMark";
import { LegalNote } from "@/components/LegalNote";
import { SocialButtons } from "@/components/SocialButtons";

const dollars = (bags: number) => currency(bagTierPrice(bags)).replace(".00", "");
// 34-point display type wraps "Laundry and Errands," on an iPhone. 30 keeps that line whole, at the same line height.
const headline = { fontSize: 30, lineHeight: 41 };

const PROMISES: { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string }[] = [
  { icon: "pricetag", title: `${dollars(5)} to ${dollars(1)} a bag`, detail: "More bags, less for each. No subscription." },
  { icon: "card", title: "Pay after we count", detail: "Only for the bags you send." },
  { icon: "navigate", title: "See every step", detail: "From your door and back to it." },
];

export default function Welcome() {
  const router = useRouter();
  const { colors } = useTheme();
  const [error, setError] = useState<string | null>(null);

  // An iPhone SE, and an iPhone app on an iPad, are 667 high. There, the ways in come before the reasons to.
  const short = useWindowDimensions().height < 750;
  const promises = (
    <View className="mt-7" style={{ gap: 18 }}>
      {PROMISES.map((p) => (
        <View key={p.title} className="flex-row items-center" accessible accessibilityLabel={`${p.title}. ${p.detail}`}>
          <View className="items-center justify-center rounded-2xl bg-primary-soft" style={{ width: 48, height: 48 }}><Ionicons name={p.icon} size={24} color={colors.primary} /></View>
          <View className="flex-1 ml-4">
            <Text variant="headline">{p.title}</Text>
            <Text variant="footnote" className="mt-0.5">{p.detail}</Text>
          </View>
        </View>
      ))}
    </View>
  );

  return (
    <Screen scroll>
      <View className={`flex-1 justify-center ${short ? "pt-6" : "pt-16"}`}>
        <BrandLockup size={short ? 36 : 44} />
        <View className="mt-4 self-start">
          <Badge label="Orange County · Now serving" tone="orange" />
        </View>
        <Text variant="display" className="mt-5" style={headline}>
          {"Laundry and Errands,\n"}
          <Text variant="display" className="text-primary" style={headline}>
            One Trip.
          </Text>
        </Text>
        <Text variant="body" className="mt-3">Leave your bags at the door. We wash, fold, and bring them back.</Text>
        {short ? null : promises}
      </View>

      <View className={short ? "mt-6" : "mt-10"}>
        <Button title="Create account" testID="welcome-signup" onPress={() => router.push("/(auth)/signup")} />
        <Button
          title="I already have an account"
          variant="ghost"
          className="mt-1"
          testID="welcome-login"
          accessibilityLabel="I already have an account"
          onPress={() => router.push("/(auth)/login")}
        />
        <Button title="See prices and where we pick up" variant="ghost" testID="welcome-look" onPress={() => router.push("/(auth)/look")} />

        <Divider label="or" />
        <SocialButtons onError={setError} />
        {error ? <Text accessibilityRole="alert" className="text-danger text-center mt-1">{error}</Text> : null}
        <LegalNote />
      </View>
      {short ? promises : null}
    </Screen>
  );
}
