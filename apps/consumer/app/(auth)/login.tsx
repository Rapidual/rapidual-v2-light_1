import { useRef, useState } from "react";
import { View, type TextInput } from "react-native";
import { useRouter } from "expo-router";
import { Screen, Text, Button, Input, Divider } from "@rapidual/ui";
import { BrandLockup } from "@/components/BrandMark";
import { SocialButtons } from "@/components/SocialButtons";
import { SupportCall } from "@/components/SupportCall";
import { signInWithEmail } from "@/lib/auth";
import { authProblem } from "@/lib/authErrors";

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const secret = useRef<TextInput>(null);

  const onSubmit = async () => {
    setError(null);
    if (!email || !password) {
      setError("Enter your email and password.");
      return;
    }
    setLoading(true);
    try {
      await signInWithEmail(email.trim(), password);
      // Route guard redirects to /(tabs) once the session lands.
    } catch (e) {
      setError(authProblem(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen scroll>
      <View>
        <View className="pt-12 pb-6">
          <BrandLockup />
          <Text variant="title" className="mt-5">Welcome back</Text>
          <Text variant="label" className="mt-2">
            Log in to schedule a pickup and track your bags.
          </Text>
        </View>

        <Input
          label="Email"
          testID="login-email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          inputMode="email"
          accessibilityLabel="Email"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => secret.current?.focus()}
        />
        <Input
          ref={secret}
          label="Password"
          testID="login-password"
          value={password}
          onChangeText={setPassword}
          placeholder="••••••••"
          secureTextEntry
          autoComplete="current-password"
          accessibilityLabel="Password"
          returnKeyType="go"
          onSubmitEditing={() => { if (!loading) void onSubmit(); }}
        />

        {error ? <Text testID="login-error" accessibilityRole="alert" className="text-danger mb-3">{error}</Text> : null}

        <Button title="Log in" loading={loading} testID="login-submit" accessibilityLabel="Log in" onPress={() => void onSubmit()} />
        <Button title="Forgot your password?" variant="ghost" className="mt-1" onPress={() => router.push({ pathname: "/(auth)/reset", params: { email: email.trim() } })} testID="login-forgot" />
        <Button
          title="New here? Create an account"
          variant="ghost"
          className="mt-1"
          onPress={() => router.replace("/(auth)/signup")}
        />

        <Divider label="or" />
        <SocialButtons onError={setError} />
        <SupportCall lead="Can't get in?" testID="login-support" />
      </View>
    </Screen>
  );
}
