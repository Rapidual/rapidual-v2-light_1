import { useRef, useState } from "react";
import { View, type TextInput } from "react-native";
import { useRouter } from "expo-router";
import { Screen, Text, Button, Input, Divider } from "@rapidual/ui";
import { BrandLockup } from "@/components/BrandMark";
import { LegalNote } from "@/components/LegalNote";
import { SocialButtons } from "@/components/SocialButtons";
import { SupportCall } from "@/components/SupportCall";
import { resendSignupEmail, signUpWithEmail } from "@/lib/auth";
import { emailProblem, isEmail, MIN_PASSWORD, needsACall } from "@/lib/authErrors";

export default function Signup() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [loading, setLoading] = useState(false);
  const mail = useRef<TextInput>(null), secret = useRef<TextInput>(null);
  const [error, setError] = useState<string | null>(null);
  /** The server wants the email confirmed first. */
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [callUs, setCallUs] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const badName = fullName.trim().length < 2, badEmail = !isEmail(email), badPassword = password.length < MIN_PASSWORD;

  const onSubmit = async () => {
    setTried(true);
    setError(null);
    setCallUs(false);
    if (badName || badEmail || badPassword) return;
    setLoading(true);
    try {
      const { session } = await signUpWithEmail(email.trim(), password, fullName.trim());
      // Signed in: the app moves to the first question by itself.
      if (!session) setSentTo(email.trim());
    } catch (e) {
      setError(emailProblem(e, "That didn't make your account. Try again."));
      setCallUs(needsACall(e));
    } finally {
      setLoading(false);
    }
  };
  const again = async (to: string) => {
    setError(null);
    setNote(null);
    setLoading(true);
    try {
      await resendSignupEmail(to);
      setNote("We sent it again. Check your spam folder too.");
    } catch (e) {
      setError(emailProblem(e, "That didn't send. Try again."));
    } finally {
      setLoading(false);
    }
  };

  if (sentTo) {
    return (
      <Screen scroll>
        <View className="pt-12" testID="signup-check-email">
          <BrandLockup />
          <Text variant="title" accessibilityRole="header" className="mt-5">Check your email</Text>
          <Text variant="body" className="mt-2 mb-6">{`We sent a link to ${sentTo}. Open it, then log in.`}</Text>
          <Button title="Log in" onPress={() => router.replace("/(auth)/login")} testID="signup-to-login" />
          {error ? <Text accessibilityRole="alert" className="text-danger mt-3" testID="signup-resend-error">{error}</Text> : null}
          {note ? <Text accessibilityRole="alert" className="mt-3" testID="signup-resend-note">{note}</Text> : null}
          <Button title="Send it again" variant="secondary" className="mt-3" loading={loading} onPress={() => void again(sentTo)} testID="signup-resend" />
          <Button title="Use a different email" variant="ghost" className="mt-2" onPress={() => { setSentTo(null); setError(null); setNote(null); }} testID="signup-again" />
          <SupportCall lead="No email after a few minutes?" testID="signup-support" />
        </View>
      </Screen>
    );
  }
  return (
    <Screen scroll>
      <View>
        <View className="pt-12 pb-6">
          <BrandLockup />
          <Text variant="title" accessibilityRole="header" className="mt-5">Create your account</Text>
        </View>
        <Input label="Full name" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => mail.current?.focus()} value={fullName} onChangeText={setFullName} autoCapitalize="words" autoComplete="name" textContentType="name" error={tried && badName ? "Enter your name" : undefined} testID="signup-name" />
        <Input ref={mail} label="Email" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => secret.current?.focus()} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" inputMode="email" error={tried && badEmail ? "Enter your whole email address" : undefined} testID="signup-email" />
        <Input ref={secret} returnKeyType="go" onSubmitEditing={() => { if (!loading) void onSubmit(); }} label={`Password (${MIN_PASSWORD} characters or more)`} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" error={tried && badPassword ? `Use at least ${MIN_PASSWORD} characters` : undefined} testID="signup-password" />
        {error ? <Text accessibilityRole="alert" className="text-danger mb-3" testID="signup-error">{error}</Text> : null}
        {callUs ? <SupportCall lead="Need a hand?" testID="signup-call" /> : null}
        <Button title="Create account" loading={loading} onPress={() => void onSubmit()} testID="signup-submit" />
        <Button title="Already have an account? Log in" variant="ghost" className="mt-1" onPress={() => router.replace("/(auth)/login")} />
        <Divider label="or" />
        <SocialButtons onError={setError} />
        <LegalNote />
      </View>
    </Screen>
  );
}
