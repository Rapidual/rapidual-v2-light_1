import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, View } from "react-native";
import { useTheme } from "./theme/ThemeProvider";

/** True when the phone asks for less motion. Starts true, so nothing moves before we know. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(true);
  useEffect(() => {
    let on = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (on) setReduce(v); }, () => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => { on = false; sub?.remove(); };
  }, []);
  return reduce;
}

/**
 * The shape of a list while it loads, so the page doesn't jump when it arrives.
 * Never words or numbers: nobody should read a placeholder as real.
 */
export function Skeleton({ rows = 3, shape = "rows", label, testID, className = "" }: { rows?: number; /** "grid" for two columns of products, "page" for one thing with its picture on top. */ shape?: "rows" | "grid" | "page"; /** Read by VoiceOver, as in "Loading your orders". */ label: string; testID?: string; className?: string }) {
  const { colors } = useTheme();
  const reduce = useReduceMotion();
  const [beat] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduce) { beat.setValue(1); return; }
    const to = (toValue: number) => Animated.timing(beat, { toValue, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([to(0.45), to(1)]));
    loop.start();
    return () => loop.stop();
  }, [beat, reduce]);
  const bar = (width: `${number}%`, height: number, top = 0) => <View style={{ width, height, marginTop: top, borderRadius: height / 2, backgroundColor: colors.surface2 }} />;
  if (shape !== "rows") {
    const picture = (style: object) => <View style={[{ borderRadius: 12, backgroundColor: colors.surface2 }, style]} />;
    return (
      <View testID={testID} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }} className={className}>
        <Animated.View style={[{ opacity: beat }, shape === "grid" ? { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 20 } : null]}>
          {shape === "grid"
            ? Array.from({ length: rows * 2 }, (_, i) => <View key={i} style={{ width: "48%" }}>{picture({ width: "100%", aspectRatio: 1 })}{bar("36%", 16, 10)}{bar(i % 3 === 0 ? "58%" : "78%", 12, 8)}</View>)
            : <>{picture({ width: "100%", height: 260, borderRadius: 18 })}{bar("62%", 24, 22)}{bar("26%", 18, 12)}{bar("44%", 14, 20)}{bar("90%", 12, 22)}{bar("72%", 12, 10)}</>}
        </Animated.View>
      </View>
    );
  }
  return (
    <View testID={testID} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }} className={`rounded-2xl bg-surface border border-line overflow-hidden ${className}`}>
      <Animated.View style={{ opacity: beat }}>
        {Array.from({ length: rows }, (_, i) => (
          <View key={i} style={{ paddingHorizontal: 16, paddingVertical: 18, borderTopWidth: i === 0 ? 0 : 1, borderColor: colors.line }}>
            {bar(i % 2 === 0 ? "55%" : "42%", 16)}
            {bar(i % 2 === 0 ? "34%" : "50%", 12, 10)}
          </View>
        ))}
      </Animated.View>
    </View>
  );
}
