import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams } from "expo-router";
import { Button, EmptyState, Input, Screen, Text, useTheme } from "@rapidual/ui";
import { useGoBack } from "@/hooks/useGoBack";
import { suggestStore } from "@/lib/storeRequests";
import { outcome } from "@/lib/haptics";

/** Ask for a local store. The request is saved for Rapidual to read. */
export default function SuggestStore() {
  const goBack = useGoBack("/(tabs)/marketplace");
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ name?: string }>();
  const [name, setName] = useState(typeof params.name === "string" ? params.name.slice(0, 80) : "");
  const [area, setArea] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const send = async () => {
    setTried(true);
    setError(null);
    if (name.trim().length < 2) return;
    setBusy(true);
    const problem = outcome(await suggestStore(name.trim(), area, note));
    setBusy(false);
    if (problem) setError(problem);
    else setSent(name.trim());
  };
  const again = () => { setSent(null); setName(""); setArea(""); setNote(""); setTried(false); };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen scroll>
        <View className="flex-row items-center pt-2 mb-4">
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" testID="nav-back" className="mr-1 items-center justify-center" style={{ width: 44, height: 44 }}>
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
          <Text variant="title" accessibilityRole="header" style={{ flexShrink: 1 }}>Suggest a store</Text>
        </View>
        {sent ? (
          <EmptyState
            testID="suggest-sent"
            icon={<Ionicons name="checkmark-circle" size={48} color={colors.primary} />}
            title={`We've added ${sent}`}
            body="The stores most people ask for are the ones we talk to first."
            action={{ label: "Done", onPress: goBack, testID: "suggest-done" }}
            secondary={{ label: "Suggest another", onPress: again, testID: "suggest-again" }}
          />
        ) : (
          <>
            <Text variant="body" className="mb-5">Which local store should deliver with Rapidual?</Text>
            <Input label="Store name" value={name} onChangeText={setName} error={tried && name.trim().length < 2 ? "Enter the store's name" : undefined} maxLength={80} autoCapitalize="words" autoFocus={!name} testID="suggest-name" />
            <Input label="City or street (optional)" value={area} onChangeText={setArea} maxLength={80} autoCapitalize="words" testID="suggest-area" />
            <Input label="What would you order? (optional)" value={note} onChangeText={setNote} maxLength={300} multiline testID="suggest-note" />
            {error ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="suggest-error">{error}</Text> : null}
            <Button title="Send" loading={busy} onPress={() => void send()} testID="suggest-send" />
          </>
        )}
      </Screen>
    </KeyboardAvoidingView>
  );
}
