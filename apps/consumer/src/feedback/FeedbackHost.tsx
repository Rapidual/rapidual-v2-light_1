import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, AppState, Image, Keyboard, KeyboardAvoidingView, PanResponder, Platform, Pressable, ScrollView, StyleSheet, useColorScheme, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, initialWindowMetrics } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Crypto from "expo-crypto";
import { useGlobalSearchParams, usePathname } from "expo-router";
import { Button, Input, palette, Sheet, Text, ThemeProvider, useBarEnd, useLargeText, useTheme, type ColorScheme } from "@rapidual/ui";
import { failure, success, tick } from "@/lib/haptics";
import { useOnReconnect } from "@/store/online";
import { useSession } from "@/store/session";
import { describe, FEEDBACK_BUILD, flushFeedback, refreshFeedbackOpen, submit, useFeedback, type FeedbackKind } from "./send";
import { snapScreen } from "./snap";
import { noteScreen, screenName } from "./trail";

const KINDS: readonly { kind: FeedbackKind; label: string; icon: keyof typeof Ionicons.glyphMap; ask: string; hint: string }[] = [
  { kind: "problem", label: "Problem", icon: "bug-outline", ask: "What went wrong?", hint: "What you tapped, and what happened instead" },
  { kind: "idea", label: "Idea", icon: "bulb-outline", ask: "What would make this better?", hint: "Anything. Small things count" },
  { kind: "praise", label: "Love it", icon: "heart-outline", ask: "What do you love?", hint: "So we don't change it" },
];

let openIt: (() => void) | null = null;
/** For the row in Account, and the crash screen. */
export const openFeedback = (): void => openIt?.();
export const useFeedbackOn = (): boolean => useFeedback((s) => s.open) && FEEDBACK_BUILD;

/** iOS draws a pushed-up screen over everything else, so this needs a window of its own. */
const Above = ({ modal, children }: { modal: boolean; children: ReactNode }) => (Platform.OS === "ios"
  // Without this, VoiceOver would see only the tab, and nothing under it.
  ? <FullWindowOverlay unstable_accessibilityContainerViewIsModal={modal}>{children}</FullWindowOverlay>
  : <>{children}</>);

/**
 * A tab on the edge of every screen, in test builds only. It opens a sheet over where you are,
 * so sending feedback never loses your place. It sits outside the app, so it's there after a crash too.
 */
export function FeedbackHost() {
  const on = useFeedbackOn();
  const signedIn = useSession((s) => s.session?.user.id ?? null);
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const path = usePathname();
  const { id } = useGlobalSearchParams<{ id?: string }>();
  useEffect(() => { noteScreen(path); }, [path]);
  // After the first screen, so launch never waits for it. And each time they come back.
  useEffect(() => {
    const first = setTimeout(() => { void refreshFeedbackOpen().then(flushFeedback); }, 1500);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") void refreshFeedbackOpen().then(flushFeedback); });
    return () => { clearTimeout(first); sub.remove(); };
  }, [signedIn]);
  useOnReconnect(() => { void flushFeedback(); });
  if (!on) return null;
  return <Feedback scheme={scheme} screen={path} about={typeof id === "string" ? id : null} />;
}

const TAB = 60;

function Feedback({ scheme, screen, about }: { scheme: ColorScheme; screen: string; about: string | null }) {
  const colors = palette[scheme];
  const { height } = useWindowDimensions();
  const { top, bottom } = initialWindowMetrics?.insets ?? { top: 0, bottom: 0 };
  const [typing, setTyping] = useState(false);
  const [open, setOpen] = useState<{ photo: string | null; screen: string } | null>(null);
  // It's out of the way while the picture is taken.
  const [hidden, setHidden] = useState(false);
  const y = useRef(new Animated.Value(height * 0.42)).current;
  const at = useRef(height * 0.42);
  const bounds = useRef({ min: 0, max: 0 });
  bounds.current = { min: top + 60, max: height - bottom - 160 };

  const begin = useCallback(() => {
    Keyboard.dismiss();
    tick();
    setHidden(true);
    // One frame without the tab, then the picture.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      void snapScreen().then((photo) => { setHidden(false); setOpen({ photo, screen }); });
    }));
  }, [screen]);
  useEffect(() => { openIt = begin; return () => { openIt = null; }; }, [begin]);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setTyping(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 6,
    onPanResponderMove: (_e, g) => y.setValue(Math.min(bounds.current.max, Math.max(bounds.current.min, at.current + g.dy))),
    onPanResponderRelease: (_e, g) => { at.current = Math.min(bounds.current.max, Math.max(bounds.current.min, at.current + g.dy)); },
  })).current;

  if (open) {
    return (
      <Above modal>
        <SafeAreaProvider initialMetrics={initialWindowMetrics} style={StyleSheet.absoluteFill}>
          <ThemeProvider scheme={scheme}><FeedbackSheet photo={open.photo} screen={open.screen} about={about} onClose={() => setOpen(null)} /></ThemeProvider>
        </SafeAreaProvider>
      </Above>
    );
  }
  if (hidden || typing) return null;
  // Only as big as the tab. A full-size layer, even an empty one, would swallow every tap in the app.
  return (
    <Above modal={false}>
      <Animated.View {...pan.panHandlers} style={{ position: "absolute", right: 0, top: 0, width: 26, height: TAB, transform: [{ translateY: y }] }}>
        <Pressable
          testID="feedback-tab"
          onPress={begin}
          accessibilityRole="button"
          accessibilityLabel="Send feedback"
          accessibilityHint="Tells the Rapidual team about this screen"
          hitSlop={{ left: 14 }}
          style={({ pressed }) => ({ width: 26, height: TAB, borderTopLeftRadius: 13, borderBottomLeftRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: colors.primary, borderWidth: 1, borderRightWidth: 0, borderColor: "rgba(255, 255, 255, 0.4)", opacity: pressed ? 1 : 0.82 })}
        >
          <Ionicons name="chatbubble-ellipses" size={15} color={colors.onPrimary} />
        </Pressable>
      </Animated.View>
    </Above>
  );
}

function FeedbackSheet({ photo, screen, about, onClose }: { photo: string | null; screen: string; about: string | null; onClose: () => void }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const bottom = useBarEnd();
  const { height } = useWindowDimensions();
  const [kind, setKind] = useState<FeedbackKind>("problem");
  const [message, setMessage] = useState("");
  const [withPhoto, setWithPhoto] = useState(true);
  const [state, setState] = useState<"writing" | "sending" | "sent" | "saved">("writing");
  const [problem, setProblem] = useState<string | null>(null);
  // One note, however many times Send is pressed.
  const id = useRef(Crypto.randomUUID()).current;
  const chosen = KINDS.find((k) => k.kind === kind)!;
  const signedIn = useSession((s) => s.session !== null);
  const picture = signedIn ? photo : null;

  const send = async () => {
    if (state === "sending") return;
    if (!message.trim()) { failure(); setProblem("Add a few words first."); return; }
    setState("sending");
    setProblem(null);
    const answer = await submit({ id, kind, message: message.trim(), screen: screenName(screen), photo: withPhoto ? picture : null, context: { ...describe(), ...(about ? { about } : {}) } });
    if (answer.problem) { failure(); setProblem(answer.problem); setState("writing"); return; }
    success();
    setState(answer.sent ? "sent" : "saved");
    AccessibilityInfo.announceForAccessibility(answer.sent ? "Sent. Thank you." : "Saved. It sends when you're back online.");
  };

  const done = state === "sent" || state === "saved";
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill}>
      <Pressable style={styles.shade} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close feedback" testID="feedback-outside" />
      <Sheet testID="feedback-sheet" style={{ overflow: "hidden" }}>
        <ScrollView bounces={false} keyboardShouldPersistTaps="handled" style={{ maxHeight: height * 0.78 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: bottom }}>
          {done ? (
            <View className="items-center py-6" testID="feedback-done">
              <Ionicons name={state === "sent" ? "checkmark-circle" : "cloud-offline-outline"} size={56} color={state === "sent" ? colors.primary : colors.ink2} />
              <Text variant="title2" accessibilityRole="header" className="mt-3 text-center">{state === "sent" ? "Thank you" : "Saved on this phone"}</Text>
              <Text variant="body" className="mt-1 text-center text-ink-2">{state === "sent" ? "The Rapidual team has it. If we answer, it's in your notifications." : "It sends on its own when you're back online."}</Text>
              <Button title="Done" className="mt-6 self-stretch" onPress={onClose} testID="feedback-close" />
            </View>
          ) : (
            <>
              <View className="flex-row items-center justify-between">
                <Text variant="title2" accessibilityRole="header" style={{ flexShrink: 1 }}>Send feedback</Text>
                <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" testID="feedback-x" hitSlop={12} style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="close" size={24} color={colors.ink2} />
                </Pressable>
              </View>
              <View className={`${large ? "" : "flex-row"} gap-2 mt-4 mb-5`} accessibilityRole="radiogroup">
                {KINDS.map((k) => (
                  <Pressable
                    key={k.kind}
                    testID={`feedback-${k.kind}`}
                    onPress={() => { tick(); setKind(k.kind); }}
                    accessibilityRole="radio"
                    accessibilityLabel={k.label}
                    accessibilityState={{ checked: kind === k.kind }}
                    className={`flex-row items-center justify-center rounded-full border px-3 ${kind === k.kind ? "bg-primary border-primary" : "bg-surface-2 border-line"}`}
                    style={{ minHeight: 44, ...(large ? null : { flex: 1 }) }}
                  >
                    <Ionicons name={k.icon} size={16} color={kind === k.kind ? colors.onPrimary : colors.ink2} />
                    <Text variant="label" className="ml-1.5" style={{ color: kind === k.kind ? colors.onPrimary : colors.ink }}>{k.label}</Text>
                  </Pressable>
                ))}
              </View>
              <Input label={chosen.ask} placeholder={chosen.hint} value={message} onChangeText={(t) => { setMessage(t); if (problem) setProblem(null); }} multiline maxLength={2000} testID="feedback-message" error={problem ?? undefined} />
              {picture ? (
                <Pressable
                  testID="feedback-photo"
                  onPress={() => { tick(); setWithPhoto((w) => !w); }}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: withPhoto }}
                  accessibilityLabel="Send a picture of this screen"
                  className="flex-row items-center mb-4"
                  style={{ minHeight: 56 }}
                >
                  <Image source={{ uri: picture }} style={{ width: 40, height: 72, borderRadius: 6, borderWidth: 1, borderColor: colors.line, opacity: withPhoto ? 1 : 0.35 }} accessibilityElementsHidden />
                  <Text variant="body" className="flex-1 ml-3">Send a picture of this screen</Text>
                  <Ionicons name={withPhoto ? "checkbox" : "square-outline"} size={24} color={withPhoto ? colors.primary : colors.ink3} />
                </Pressable>
              ) : null}
              <Button title="Send" loading={state === "sending"} onPress={() => void send()} testID="feedback-send" />
              <Text variant="footnote" className="mt-3 text-center">We also get the screen you're on, your app version, and any recent errors.</Text>
            </>
          )}
        </ScrollView>
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(6, 12, 24, 0.55)" },
});
