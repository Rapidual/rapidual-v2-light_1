import { useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Button, Input, Screen, Text, useTheme } from "@rapidual/ui";
import { BrandLockup } from "@/components/BrandMark";
import { nameOf, saveDetails } from "@/lib/details";
import { phoneDigits } from "@/lib/driverApplication";
import { useAddressDraft } from "@/store/addressDraft";
import { useSession } from "@/store/session";
import { outcome } from "@/lib/haptics";

const STEPS = [
  { icon: "bag-handle", text: "Leave your bags at the door" },
  { icon: "sparkles", text: "We wash, dry, and fold them" },
  { icon: "home", text: "They're back the next weekday" },
] as const;

/** Right after signing up, once. One thing to do: say where to pick up. */
export default function Onboarding() {
  const router = useRouter();
  const { colors } = useTheme();
  const user = useSession((s) => s.user);
  // Google and Apple usually give us the name. Then there's nothing to ask.
  const [known] = useState(() => nameOf(user));
  const [name, setName] = useState(known);
  const [phone, setPhone] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const digits = phoneDigits(phone);
  const badName = name.trim().length < 2, badPhone = phone.trim() !== "" && !digits;

  const next = async () => {
    setTried(true);
    setError(null);
    if (badName || badPhone) return;
    if (user && (name.trim() !== known || digits)) {
      setBusy(true);
      const problem = outcome(await saveDetails(user.id, { name, phone: digits ?? "" }));
      setBusy(false);
      if (problem) { setError(problem); return; }
    }
    useAddressDraft.getState().begin("book");
    router.replace("/address/search");
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen scroll>
        <View testID="onboarding-screen">
          <View className="pt-10 mb-5">
            <BrandLockup />
            <Text variant="title" accessibilityRole="header" className="mt-5">How it works</Text>
          </View>
          {STEPS.map((s) => (
            <View key={s.text} className="flex-row items-center mb-4">
              <Ionicons name={s.icon} size={24} color={colors.primary} />
              <Text variant="body" className="ml-3 flex-1">{s.text}</Text>
            </View>
          ))}
          <View className="mt-4">
            {known.length >= 2 ? null : <Input label="Your name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" maxLength={120} error={tried && badName ? "Enter your name" : undefined} testID="onboarding-name" />}
            <Input label="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={20} error={tried && badPhone ? "Enter all 10 digits, or leave it empty" : undefined} testID="onboarding-phone" />
            <Text variant="footnote" className="-mt-2 mb-5">So we can call you if something goes wrong with an order.</Text>
          </View>
          {error ? <Text accessibilityRole="alert" className="text-danger mb-3" testID="onboarding-error">{error}</Text> : null}
          <Button title="Add my address" loading={busy} onPress={() => void next()} testID="onboarding-next" />
          <Button title="Look around first" variant="ghost" className="mt-2" disabled={busy} onPress={() => router.replace("/(tabs)")} testID="onboarding-skip" />
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}
