import { useEffect, useState } from "react";
import { Pressable, View, ActivityIndicator } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { authProblem } from "@/lib/authErrors";
import { isAppleAuthAvailable, signInWithApple, signInWithGoogle } from "@/lib/auth";

function SocialButton({
  icon,
  label,
  onPress,
  loading,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  loading: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: loading }}
      className="flex-row items-center justify-center rounded-2xl bg-navy-600 border border-navy-500 px-5 py-4 mb-3 active:opacity-80"
    >
      {loading ? (
        <ActivityIndicator color={colors.ink} />
      ) : (
        <>
          <Ionicons name={icon} size={20} color={colors.ink} />
          <Text className="text-ink font-semibold text-base ml-3">{label}</Text>
        </>
      )}
    </Pressable>
  );
}

export function SocialButtons({ onError }: { onError: (msg: string) => void }) {
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [busy, setBusy] = useState<"apple" | "google" | null>(null);

  useEffect(() => {
    isAppleAuthAvailable().then(setAppleAvailable, () => setAppleAvailable(false));
  }, []);

  const run = async (provider: "apple" | "google", fn: () => Promise<void>) => {
    setBusy(provider);
    onError("");
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof Error && /cancel/i.test(e.message))) onError(authProblem(e, `${provider === "apple" ? "Apple" : "Google"} sign-in didn't work. Try again, or use your email.`));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View>
      {appleAvailable ? (
        <SocialButton
          icon="logo-apple"
          label="Continue with Apple"
          loading={busy === "apple"}
          onPress={() => void run("apple", signInWithApple)}
        />
      ) : null}
      <SocialButton
        icon="logo-google"
        label="Continue with Google"
        loading={busy === "google"}
        onPress={() => void run("google", signInWithGoogle)}
      />
    </View>
  );
}
