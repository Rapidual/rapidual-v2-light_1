import { useEffect, useState } from "react";
import { ActivityIndicator, Animated, PanResponder, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text, useReduceMotion } from "@rapidual/ui";
import { success, tick } from "@/staff/lib/haptics";
import { useColors } from "@/theme/tokens";

const KNOB = 56;
const PAD = 4;
/** How far along the track counts as meant. */
export const SWIPE_COMMIT = 0.85;

/** Where a swipe ends up: 0 at rest, 1 at the end. */
export const swipeProgress = (dx: number, width: number) => {
  const travel = width - KNOB - PAD * 2;
  return travel <= 0 ? 0 : Math.min(1, Math.max(0, dx / travel));
};

interface SwipeInput { width: number; off: boolean; onConfirm: () => void; reduce?: boolean }

/** Long enough for the screen to say it's working on it. */
const HEARD_MS = 1500;

/** The gesture, outside React, so a move never waits for a render. */
export function createSwipe() {
  const x = new Animated.Value(0);
  let input: SwipeInput = { width: 0, off: true, onConfirm: () => undefined, reduce: true };
  let passed = false;
  // One swipe is one confirm. A second before the screen caught up would send it twice.
  let sent: ReturnType<typeof setTimeout> | null = null;
  const rest = () => { if (sent) clearTimeout(sent); sent = null; if (input.reduce !== false) x.setValue(0); else Animated.spring(x, { toValue: 0, useNativeDriver: false, bounciness: 4 }).start(); };
  const { panHandlers } = PanResponder.create({
    onStartShouldSetPanResponder: () => !input.off && !sent,
    onMoveShouldSetPanResponder: (_e, g) => !input.off && !sent && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { passed = false; },
    onPanResponderMove: (_e, g) => {
      const at = swipeProgress(g.dx, input.width);
      x.setValue(at);
      const now = at >= SWIPE_COMMIT;
      if (now !== passed) {
        passed = now;
        tick();
      }
    },
    onPanResponderRelease: (_e, g) => {
      if (sent) return;
      if (input.off || swipeProgress(g.dx, input.width) < SWIPE_COMMIT) {
        rest();
        return;
      }
      x.setValue(1);
      success();
      // Nothing came of it, like a check that said no. The knob goes back, ready to try again.
      sent = setTimeout(() => { if (!input.off) rest(); else sent = null; }, HEARD_MS);
      input.onConfirm();
    },
    onPanResponderTerminate: rest,
  });
  return { x, rest, panHandlers, update: (next: SwipeInput) => { input = next; } };
}

/**
 * For the taps that can't be undone: a pickup, a delivery, a charge. A pocket
 * or a glove can't trigger it. Screen readers get one Confirm action.
 */
export function SwipeToConfirm({
  label,
  busy = false,
  disabled = false,
  onConfirm,
  testID,
}: {
  label: string;
  busy?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  testID?: string;
}) {
  const colors = useColors();
  const [swipe] = useState(createSwipe);
  const [width, setWidth] = useState(0);
  const reduce = useReduceMotion();
  const off = busy || disabled;
  useEffect(() => { swipe.update({ width, off, onConfirm, reduce }); }, [off, onConfirm, reduce, swipe, width]);
  // A finished or failed action puts the knob back.
  useEffect(() => { if (!busy) swipe.rest(); }, [busy, swipe]);
  const { x } = swipe;

  const travel = Math.max(0, width - KNOB - PAD * 2);
  return (
    <View>
      <View
        testID={testID}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint="Swipe right to confirm"
        accessibilityState={{ disabled: off, busy }}
        accessibilityActions={[{ name: "activate", label }]}
        onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === "activate" && !off) onConfirm(); }}
        style={{
          minHeight: KNOB + PAD * 2, borderRadius: (KNOB + PAD * 2) / 2, padding: PAD, justifyContent: "center",
          backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line, opacity: disabled ? 0.45 : 1,
        }}
        {...swipe.panHandlers}
      >
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute", left: PAD, top: PAD, bottom: PAD, borderRadius: KNOB / 2, backgroundColor: colors.primarySoft,
            width: x.interpolate({ inputRange: [0, 1], outputRange: [KNOB, KNOB + travel] }),
          }}
        />
        <Text
          pointerEvents="none"
          // It wraps, and the track grows with it. Past this it would fill the screen.
          maxFontSizeMultiplier={2}
          style={{ textAlign: "center", color: colors.ink, fontWeight: "700", fontSize: 16, paddingLeft: KNOB + 8, paddingRight: 16, paddingVertical: 8 }}
        >
          {busy ? "Saving…" : label}
        </Text>
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute", left: PAD, width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: colors.primary,
            alignItems: "center", justifyContent: "center",
            transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, travel] }) }],
          }}
        >
          {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Ionicons name="chevron-forward" size={26} color={colors.onPrimary} />}
        </Animated.View>
      </View>
      {/* A phone sees the whole track as one button. This is only where the knob rests, for the tests to start from. */}
      {testID ? <View testID={`${testID}-knob`} collapsable={false} pointerEvents="none" style={{ position: "absolute", left: PAD, top: PAD, bottom: PAD, width: KNOB }} /> : null}
    </View>
  );
}
