import { StyleSheet, Text as RNText, type TextProps, type TextStyle } from "react-native";
import type { ReactNode } from "react";
import { useTheme } from "./theme/ThemeProvider";
import { maxGrowth, typeScale } from "./theme/tokens";

type Variant =
  | "display"
  | "title"
  | "title1"
  | "title2"
  | "heading"
  | "headline"
  | "body"
  | "callout"
  | "subhead"
  | "label"
  | "footnote"
  | "caption"
  | "eyebrow"
  | "metric"
  | "eta";

const STYLE: Record<Variant, TextStyle> = {
  // A title beside a back arrow wraps instead of running off the screen.
  display: { ...typeScale.display, flexShrink: 1 },
  title: { ...typeScale.title1, flexShrink: 1 },
  title1: { ...typeScale.title1, flexShrink: 1 },
  title2: { ...typeScale.title2, flexShrink: 1 },
  heading: typeScale.headline,
  headline: typeScale.headline,
  body: typeScale.body,
  callout: typeScale.callout,
  subhead: typeScale.subhead,
  label: { ...typeScale.subhead, fontWeight: "500" },
  footnote: typeScale.footnote,
  caption: typeScale.caption,
  eyebrow: { ...typeScale.caption, letterSpacing: 0.6 },
  metric: { ...typeScale.metric, fontVariant: ["tabular-nums"] },
  eta: { ...typeScale.eta, fontVariant: ["tabular-nums"] },
};

const GROWTH: Record<Variant, number> = {
  display: maxGrowth.display,
  title: maxGrowth.title1,
  title1: maxGrowth.title1,
  title2: maxGrowth.title2,
  heading: maxGrowth.headline,
  headline: maxGrowth.headline,
  body: maxGrowth.body,
  callout: maxGrowth.callout,
  subhead: maxGrowth.subhead,
  label: maxGrowth.subhead,
  footnote: maxGrowth.footnote,
  caption: maxGrowth.caption,
  eyebrow: maxGrowth.caption,
  metric: maxGrowth.metric,
  eta: maxGrowth.eta,
};

const COLOR: Record<Variant, string> = {
  display: "text-ink",
  title: "text-ink",
  title1: "text-ink",
  title2: "text-ink",
  heading: "text-ink",
  headline: "text-ink",
  body: "text-ink",
  callout: "text-ink",
  subhead: "text-ink-2",
  label: "text-ink-2",
  footnote: "text-ink-2",
  caption: "text-ink-3",
  eyebrow: "text-ink-3",
  metric: "text-ink",
  eta: "text-ink",
};

const words = (node: ReactNode): string =>
  typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(words).join("") : " ";

/** The biggest letters on any screen, in points. The same as the display size at its limit. */
const LARGEST = 60;
/** Space a word can't use: the page's margins and a card's, both sides. */
const MARGINS = 112;
/** How wide a letter is, for its size. Bold is wider. */
const LETTER = { regular: 0.58, bold: 0.62 };

/**
 * How far text can grow before its longest word is wider than the screen. Past
 * that, "Notifications" breaks in the middle, which is harder to read than a
 * slightly smaller word. It never goes below a third larger than normal.
 */
export function wordFit(text: string, fontSize: number, bold: boolean, screen: number): number {
  const longest = text.split(/[\s\-–—/]+/).reduce((most, word) => Math.max(most, word.length), 0);
  if (longest < 8) return Infinity;
  return Math.max(1.33, (screen - MARGINS) / (longest * fontSize * (bold ? LETTER.bold : LETTER.regular)));
}

export function Text({
  variant = "body",
  className = "",
  style,
  maxFontSizeMultiplier = GROWTH[variant],
  ...rest
}: TextProps & { variant?: Variant }) {
  const { width, fontScale } = useTheme();
  const flat = StyleSheet.flatten([STYLE[variant], style]);
  let growth = maxFontSizeMultiplier ?? GROWTH[variant];
  // The limits above are for each variant's own size. A larger size set by hand stops at the same place.
  if (fontScale > 1.3) growth = Math.min(growth, Math.max(1.33, LARGEST / (flat.fontSize ?? 17)), wordFit(words(rest.children), flat.fontSize ?? 17, Number(flat.fontWeight ?? 400) >= 600, width));
  // A size set by hand without a line height would be cut off by the variant's.
  const own = StyleSheet.flatten(style);
  const tall = own?.fontSize && !own.lineHeight && own.fontSize * 1.15 > (STYLE[variant].lineHeight ?? 0) ? { lineHeight: Math.round(own.fontSize * 1.25) } : null;
  // Both classes set a color, and the stylesheet order would pick ink over danger.
  // A color passed as a style has the same problem on web.
  const color = /(^|\s)text-danger(\s|$)/.test(className) || own?.color ? "" : COLOR[variant];
  return (
    <RNText
      className={`${color} ${variant === "eyebrow" ? "uppercase" : ""} ${className}`}
      style={[STYLE[variant], tall, style]}
      maxFontSizeMultiplier={growth}
      {...rest}
    />
  );
}
