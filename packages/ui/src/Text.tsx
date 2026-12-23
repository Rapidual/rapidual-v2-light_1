import { Text as RNText, type TextProps, type TextStyle } from "react-native";
import { typeScale } from "./theme/tokens";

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
  display: typeScale.display,
  title: typeScale.title1,
  title1: typeScale.title1,
  title2: typeScale.title2,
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

export function Text({
  variant = "body",
  className = "",
  style,
  ...rest
}: TextProps & { variant?: Variant }) {
  // Both classes set a color, and the stylesheet order would pick ink over danger.
  const color = /(^|\s)text-danger(\s|$)/.test(className) ? "" : COLOR[variant];
  return (
    <RNText
      className={`${color} ${variant === "eyebrow" ? "uppercase" : ""} ${className}`}
      style={[STYLE[variant], style]}
      {...rest}
    />
  );
}
