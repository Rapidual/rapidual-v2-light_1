import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button, Input, Screen, Text } from "@rapidual/ui";
import { BrandLockup } from "@/components/BrandMark";
import { SupportCall } from "@/components/SupportCall";
import { resetPassword, sendResetCode, signOut } from "@/lib/auth";
import { authProblem, emailProblem, isEmail, MIN_PASSWORD } from "@/lib/authErrors";
import { useSession } from "@/store/session";

/** A code by email, then a new password. The code works from any phone or computer's inbox. */
export default function Reset() {
  const router = useRouter();
  const { email: given = "" } = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(given);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<"send" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [codeUsed, setCodeUsed] = useState(false);
  const saving = useRef(false);
  // Leaving halfway mustn't leave them signed in with no password they know.
  useEffect(() => () => {
    if (saving.current || !useSession.getState().holding) return;
    void signOut().catch(() => undefined).finally(() => useSession.getState().setHolding(false));
  }, []);

  const send = async (again: boolean) => {
    setTried(true);
    setError(null);
    setNote(null);
    if (!isEmail(email)) return;
    setBusy("send");
    try {
      await sendResetCode(email.trim());
      setSent(true);
      setTried(false);
      if (again) setNote("We sent a new code. The old one doesn't work anymore.");
    } catch (e) {
      setError(emailProblem(e, "That didn't send. Try again."));
    } finally {
      setBusy(null);
    }
  };
  const digits = code.replace(/\D/g, "");
  const badCode = !codeUsed && digits.length < 6, badPassword = password.length < MIN_PASSWORD;
  const save = async () => {
    setTried(true);
    setError(null);
    setNote(null);
    if (badCode || badPassword) return;
    setBusy("save");
    saving.current = true;
    try {
      // Then the app opens by itself.
      await resetPassword({ email: email.trim(), code: digits, password, codeUsed, onCodeUsed: () => setCodeUsed(true) });
    } catch (e) {
      setError(authProblem(e, "That didn't save. Try again."));
      setBusy(null);
    } finally {
      saving.current = false;
    }
  };

  return (
    <Screen scroll>
      <View>
        <View className="pt-12">
          <BrandLockup />
          <Text variant="title" accessibilityRole="header" className="mt-5">{sent ? "Check your email" : "Reset your password"}</Text>
        </View>
        <Text variant="body" className="mt-2 mb-6">{sent ? `If ${email.trim()} has an account, a code is on its way.` : "We'll email you a code."}</Text>
        {sent ? (
          <>
            {codeUsed ? null : <Input label="Code from the email" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={10} error={tried && badCode ? "Enter all the numbers in the code" : undefined} testID="reset-code" />}
            <Input returnKeyType="go" onSubmitEditing={() => { if (busy === null) void save(); }} label={`New password (${MIN_PASSWORD} characters or more)`} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" error={tried && badPassword ? `Use at least ${MIN_PASSWORD} characters` : undefined} testID="reset-password" />
          </>
        ) : <Input label="Email" returnKeyType="send" onSubmitEditing={() => { if (busy === null) void send(false); }} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" inputMode="email" error={tried && !isEmail(email) ? "Enter your whole email address" : undefined} testID="reset-email" />}
        {error ? <Text accessibilityRole="alert" className="text-danger mb-3" testID="reset-error">{error}</Text> : null}
        {note ? <Text accessibilityRole="alert" className="mb-3" testID="reset-note">{note}</Text> : null}
        {sent ? (
          <>
            <Button title="Save and log in" loading={busy === "save"} disabled={busy === "send"} onPress={() => void save()} testID="reset-save" />
            {codeUsed ? null : <Button title="Send a new code" variant="ghost" className="mt-2" loading={busy === "send"} disabled={busy === "save"} onPress={() => void send(true)} testID="reset-again" />}
          </>
        ) : <Button title="Email me a code" loading={busy === "send"} onPress={() => void send(false)} testID="reset-send" />}
        <Button title="Back to log in" variant="ghost" className="mt-2" disabled={busy === "save"} onPress={() => router.replace("/(auth)/login")} testID="reset-back" />
        <SupportCall lead={sent ? "No email after a few minutes?" : "Can't get in?"} testID="reset-support" />
      </View>
    </Screen>
  );
}
