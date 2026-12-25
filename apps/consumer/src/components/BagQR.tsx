import type { ComponentType } from "react";
import { View } from "react-native";
import { Text } from "@rapidual/ui";

interface QRProps { value: string; size: number; backgroundColor: string; color: string }

let QRCode: ComponentType<QRProps> | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  QRCode = (require("react-native-qrcode-svg") as { default?: ComponentType<QRProps> }).default ?? null;
} catch {
  QRCode = null;
}

/** A scannable code, or the tag to type in. Never a pattern that only looks like a code. */
export function BagQR({ value, size = 96 }: { value: string; size?: number }) {
  // Always dark on white, in either theme. A scanner can't read it the other way around.
  if (QRCode) return <View style={{ backgroundColor: "#FFFFFF", padding: 8, borderRadius: 12 }}><QRCode value={value} size={size} backgroundColor="#FFFFFF" color="#17181C" /></View>;
  return (
    <View style={{ width: size, height: size }} className="items-center justify-center">
      <Text variant="caption" className="text-center">{value}</Text>
    </View>
  );
}
