import { useState } from "react";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Input, Text, palette } from "@rapidual/ui";
import { supabaseConfigured } from "@/env";
import { saidWhy } from "@/saidWhy";
import { supabase } from "@/supabase";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = async () => {
    setBusy(true);
    setError(null);
    if (!supabaseConfigured()) {
      setBusy(false);
      setError("This build isn't connected to Rapidual yet.");
      return;
    }
    const { error: signError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (signError) setError(saidWhy(signError, "That email or password didn't match."));
  };

  return (
    <SafeAreaView className="flex-1 bg-bg" style={{ flex: 1, backgroundColor: palette.dark.bg }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} className="flex-1 justify-center px-5" style={{ flex: 1, justifyContent: "center", paddingHorizontal: 20 }}>
        <Text variant="title1">Rapidual Driver</Text>
        <Text variant="body" className="mt-2 text-ink-2">
          Sign in with the same account you use for Drive. Today's stops load from dispatch.
        </Text>
        <View className="mt-6" style={{ gap: 12 }}>
          <Input label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoCorrect={false} />
          <Input label="Password" value={password} onChangeText={setPassword} secureTextEntry />
          {error ? (
            <Text variant="footnote" className="text-danger">
              {error}
            </Text>
          ) : null}
          <Button title="Sign in" loading={busy} disabled={!email.trim() || !password} onPress={() => void signIn()} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
