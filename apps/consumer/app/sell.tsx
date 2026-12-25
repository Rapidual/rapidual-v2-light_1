import { useCallback, useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Button, EmptyState, Input, Screen, Text, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { ShopHeader } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { phoneDigits } from "@/lib/driverApplication";
import { applyAsPartner, fetchApplyOpen, fetchMyPartner } from "@/partner/data";
import { Problem } from "@/partner/parts";
import { useRoles } from "@/store/roles";
import { useSession } from "@/store/session";

const STEPS = [
  { icon: "document-text", text: "Tell us who you are" },
  { icon: "storefront", text: "Add your store and what you sell" },
  { icon: "checkmark-circle", text: "We check it and let you know" },
] as const;

/** A store asks to sell with Rapidual. */
export default function Sell() {
  const router = useRouter();
  const goBack = useGoBack("/(tabs)/profile");
  const { colors } = useTheme();
  const userId = useSession((s) => s.user?.id);
  const refresh = useRoles((s) => s.refresh);
  const [state, setState] = useState<"loading" | "error" | "open" | "closed" | "member">("loading");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [mine, open] = await Promise.all([fetchMyPartner(), fetchApplyOpen()]);
    setState(mine === undefined || open === undefined ? "error" : mine ? "member" : open ? "open" : "closed");
  }, []);
  useEffect(() => { void load(); }, [load]);
  const enter = useCallback(async () => {
    // The store's side opens once the phone knows they have one.
    if (userId) await refresh(userId);
    router.replace("/(partner)/my-store");
  }, [refresh, router, userId]);
  const digits = phoneDigits(phone);
  const send = async () => {
    setTried(true);
    setError(null);
    if (name.trim().length < 2 || contact.trim().length < 2 || !digits) return;
    setBusy(true);
    const problem = await applyAsPartner(name.trim(), contact.trim(), digits);
    if (problem) setError(problem);
    else await enter();
    setBusy(false);
  };
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen scroll>
        <ShopHeader title="Sell with Rapidual" onBack={goBack} />
        {state === "loading" || state === "error" ? <LoadState status={state} what="this page" onRetry={() => { setState("loading"); void load(); }} testID="sell" />
          : state === "member" ? <EmptyState testID="sell-member" title="You already have a store account" action={{ label: "Open my store", onPress: () => void enter(), testID: "sell-enter" }} />
            : state === "closed" ? <EmptyState testID="sell-closed" title="We aren't taking new stores yet" body="Tell us about yours, and we'll reach out when we are." action={{ label: "Suggest a store", onPress: () => router.replace("/suggest-store"), testID: "sell-suggest" }} />
              : (
                <View testID="sell-screen">
                  <Text variant="body" className="mb-4">Your customers order here, and our driver brings it to them.</Text>
                  {STEPS.map((s) => (
                    <View key={s.text} className="flex-row items-center mb-3">
                      <Ionicons name={s.icon} size={22} color={colors.primary} />
                      <Text variant="body" className="ml-3 flex-1">{s.text}</Text>
                    </View>
                  ))}
                  <Input className="mt-3" label="Business name" value={name} onChangeText={setName} maxLength={80} autoCapitalize="words" error={tried && name.trim().length < 2 ? "Enter your business name" : undefined} testID="sell-name" />
                  <Input label="Your name" value={contact} onChangeText={setContact} maxLength={120} autoCapitalize="words" autoComplete="name" error={tried && contact.trim().length < 2 ? "Enter your name" : undefined} testID="sell-contact" />
                  <Input label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" maxLength={20} error={tried && !digits ? "Enter all 10 digits" : undefined} testID="sell-phone" />
                  <Problem message={error} testID="sell-error" />
                  <Button title="Apply" loading={busy} onPress={() => void send()} testID="sell-send" />
                </View>
              )}
      </Screen>
    </KeyboardAvoidingView>
  );
}
