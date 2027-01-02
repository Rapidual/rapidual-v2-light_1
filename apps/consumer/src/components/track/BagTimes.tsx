import { bagName } from "@/lib/bagName";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { whenLabel } from "@rapidual/shared";
import { Text, useLargeText, useTheme } from "@rapidual/ui";
import { BAG_CUSTODY_LABEL } from "@rapidual/utils";
import type { BagScan } from "@/data/track";
import type { BagTag } from "@/lib/bags";

/** One bag. Tap it to see each time it was scanned. */
export function BagTimes({ tag, scans }: { tag: BagTag; scans: readonly BagScan[] }) {
  const { colors } = useTheme();
  const large = useLargeText();
  const [open, setOpen] = useState(false);
  return (
    <View testID={`bag-${tag.tagId}`}>
      <Pressable
        onPress={() => setOpen(!open)} disabled={scans.length === 0} accessibilityRole="button" accessibilityState={{ expanded: open, disabled: scans.length === 0 }}
        accessibilityLabel={`Bag ${bagName(tag)}, ${BAG_CUSTODY_LABEL[tag.custody]}`} className="flex-row flex-wrap items-center py-2" style={{ minHeight: 44 }}
      >
        <Ionicons name="qr-code" size={16} color={colors.primary} />
        <Text variant="body" className="ml-3 text-sm" maxFontSizeMultiplier={2.2} style={{ flexGrow: 1, flexShrink: 1 }}>{bagName(tag)}</Text>
        <Text variant="caption">{BAG_CUSTODY_LABEL[tag.custody]}</Text>
        {scans.length > 0 ? <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={colors.ink3} style={{ marginLeft: 8 }} /> : null}
      </Pressable>
      {open ? (
        <View className="ml-7 pb-3" testID={`bag-times-${tag.tagId}`}>
          {scans.map((s) => (
            <View key={`${s.to}-${s.at}`} accessible accessibilityLabel={`${BAG_CUSTODY_LABEL[s.to]}, ${whenLabel(s.at)}`} className={large ? "py-1" : "flex-row justify-between py-1"}>
              <Text variant="footnote">{BAG_CUSTODY_LABEL[s.to]}</Text>
              <Text variant="footnote">{whenLabel(s.at)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
