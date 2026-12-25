import { Component, useEffect, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, Text, useColorScheme } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import { SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";
import { palette } from "@rapidual/ui";

/**
 * What someone sees instead of a blank screen. It uses plain React Native parts and
 * no theme, because the theme could be what broke. It never shows the error itself,
 * which can hold a name or an address.
 */
export function CrashScreen({ onRetry }: { onRetry: () => void }) {
  const c = palette[useColorScheme() === "dark" ? "dark" : "light"];
  // If it broke while opening, the splash screen is still covering this.
  useEffect(() => { void SplashScreen.hideAsync().catch(() => undefined); }, []);
  return (
    <ScrollView testID="crash-screen" style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24 }}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={2} style={{ color: c.ink, fontSize: 28, fontWeight: "700" }}>Something went wrong</Text>
      <Text style={{ color: c.ink2, fontSize: 17, lineHeight: 24, marginTop: 12 }}>Your orders are safe. Try again, and if it keeps happening, close the app and open it again.</Text>
      <Pressable testID="crash-retry" accessibilityRole="button" onPress={onRetry} style={({ pressed }) => ({ marginTop: 28, minHeight: 56, borderRadius: 28, paddingHorizontal: 20, paddingVertical: 14, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.primaryPressed : c.primary })}>
        <Text style={{ color: c.onPrimary, fontSize: 17, fontWeight: "600" }}>Try again</Text>
      </Pressable>
      <Pressable accessibilityRole="link" onPress={() => { Linking.openURL(SUPPORT_TEL_URL).catch(() => undefined); }} style={{ minHeight: 48, marginTop: 8, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ color: c.primary, fontSize: 17, fontWeight: "600", textAlign: "center" }}>Call support, {SUPPORT_PHONE}</Text>
      </Pressable>
    </ScrollView>
  );
}

/** `instead` is what shows after a crash. Without it, the crash screen does. */
export class CrashBoundary extends Component<{ children: ReactNode; onError: (error: Error) => void; instead?: ReactNode }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError() { return { broke: true }; }
  componentDidCatch(error: Error) { this.props.onError(error); }
  render() {
    if (this.state.broke && this.props.instead !== undefined) return this.props.instead;
    return this.state.broke ? <CrashScreen onRetry={() => this.setState({ broke: false })} /> : this.props.children;
  }
}
