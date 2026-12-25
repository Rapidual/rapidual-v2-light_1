import { useCallback, useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { Button, Input, Screen, Text } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { ShopHeader } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { fetchDetails, saveDetails, type Details } from "@/lib/details";
import { phoneDigits, showPhone } from "@/lib/driverApplication";
import { useSession } from "@/store/session";
import { outcome } from "@/lib/haptics";

/** Name and phone. The email is how they sign in, so it only shows. */
export default function MyDetails() {
  const goBack = useGoBack("/(tabs)/profile");
  const user = useSession((s) => s.user);
  const id = user?.id;
  const [state, setState] = useState<Details | "loading" | "error">("loading");
  const load = useCallback(async () => {
    if (id) setState((await fetchDetails(id)) ?? "error");
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen scroll>
        <ShopHeader title="Your details" onBack={goBack} />
        {typeof state === "string" || !id ? <LoadState status={state === "error" ? "error" : "loading"} what="your details" onRetry={() => { setState("loading"); void load(); }} testID="details" />
          : <Form userId={id} email={user?.email ?? null} was={state} onDone={goBack} />}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function Form({ userId, email, was, onDone }: { userId: string; email: string | null; was: Details; onDone: () => void }) {
  const [name, setName] = useState(was.name);
  const [phone, setPhone] = useState(was.phone ? showPhone(phoneDigits(was.phone) ?? was.phone) : "");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const digits = phoneDigits(phone);
  const badName = name.trim().length < 2, badPhone = phone.trim() !== "" && !digits;
  const save = async () => {
    setTried(true);
    setError(null);
    if (badName || badPhone) return;
    setBusy(true);
    const problem = outcome(await saveDetails(userId, { name, phone: digits ?? "" }));
    setBusy(false);
    if (problem) setError(problem);
    else onDone();
  };
  return (
    <View testID="details-screen">
      <Input label="Name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" maxLength={120} error={tried && badName ? "Enter your name" : undefined} testID="details-name" />
      <Input label="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={20} error={tried && badPhone ? "Enter all 10 digits, or leave it empty" : undefined} testID="details-phone" />
      <Text variant="footnote" className="-mt-2 mb-5">So we can call you if something goes wrong with an order.</Text>
      {email ? <><Text variant="label">Email</Text><Text variant="body" className="mt-1 mb-6" testID="details-email">{email}</Text></> : null}
      {error ? <Text accessibilityRole="alert" className="text-danger mb-3" testID="details-error">{error}</Text> : null}
      <Button title="Save" loading={busy} onPress={() => void save()} testID="details-save" />
    </View>
  );
}
