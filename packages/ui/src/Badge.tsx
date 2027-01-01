import { StatusChip, type StatusTone } from "./StatusChip";

type Tone = "orange" | "navy" | "success" | "warning" | StatusTone;

const MAP: Record<Tone, StatusTone> = {
  orange: "accent",
  navy: "neutral",
  success: "primary",
  warning: "accent",
  neutral: "neutral",
  primary: "primary",
  accent: "accent",
  danger: "danger",
};

/** @deprecated Use StatusChip. Kept so existing call sites keep a label. */
export function Badge({ label, tone = "navy" }: { label: string; tone?: Tone }) {
  return <StatusChip label={label} tone={MAP[tone]} />;
}
