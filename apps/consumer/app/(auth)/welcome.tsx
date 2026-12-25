import { View } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Screen, Text, Button, Badge, Divider } from "@rapidual/ui";
import { bagTierPrice, currency } from "@rapidual/utils";
import { LegalNote } from "@/components/LegalNote";
import { SocialButtons } from "@/components/SocialButtons";

const dollars = (bags: number) => currency(bagTierPrice(bags)).replace(".00", "");

export default function Welcome() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  return (
    <Screen scroll>
      <View className="flex-1 justify-center pt-16">
        <Badge label="Orange County · Now serving" tone="orange" />
        <Text variant="display" className="mt-5">
          Laundry that{"\n"}rides the{" "}
          <Text variant="display" className="text-primary">
            same route.
          </Text>
        </Text>
        <Text variant="label" className="mt-3 leading-6">
          Per-bag wash, dry, and fold with live tracking and chain-of-custody photos.
          You save a card when you schedule, and you are charged after WashHQ counts the bags.
          No subscription.
        </Text>

        <View className="flex-row gap-3 mt-8">
          {[
            { k: "Per bag", v: `${dollars(5)} to ${dollars(1)}` },
            { k: "Charge", v: "After count" },
            { k: "Tracking", v: "Live" },
          ].map((s) => (
            <View key={s.k} className="flex-1 rounded-2xl bg-navy-700 border border-navy-600/60 p-4">
              <Text variant="caption">{s.k.toUpperCase()}</Text>
              <Text variant="heading" className="text-primary mt-1">
                {s.v}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <View className="mt-10">
        <Button title="Create account" testID="welcome-signup" onPress={() => router.push("/(auth)/signup")} />
        <Button
          title="I already have an account"
          variant="ghost"
          className="mt-1"
          testID="welcome-login"
          accessibilityLabel="I already have an account"
          onPress={() => router.push("/(auth)/login")}
        />

        <Divider label="or" />
        <SocialButtons onError={setError} />
        {error ? <Text accessibilityRole="alert" className="text-danger text-center mt-1">{error}</Text> : null}
        <LegalNote />
      </View>
    </Screen>
  );
}
