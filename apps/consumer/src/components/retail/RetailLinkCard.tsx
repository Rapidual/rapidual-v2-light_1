import { View, Pressable, type StyleProp, type ViewStyle } from "react-native";
import { Card, Text, space, useLargeText } from "@rapidual/ui";
import { useColors } from "@/theme/tokens";
import { RETAIL_PARTNERS, type RetailPartner } from "@/data/retailers";
import { HOME_LINK_ORDER, retailerWordmark } from "@/data/retailerMarks";
import { SectionHeader } from "@/components/home/SectionHeader";
import { retailerSiteHint } from "@/lib/retailerSites";

const TILE_LABEL: Record<string, string> = {
  homedepot: "Home Depot",
  ulta: "ULTA",
  bedbathbeyond: "Bed Bath",
};

export function retailTileLabel(partner: RetailPartner): string {
  return TILE_LABEL[partner.id] ?? partner.name;
}

/**
 * The store's name as text. No logo image ships until that store gives written
 * permission. Status is in data/retailerMarks.ts.
 */
export function RetailMark({ partner, small }: { partner: RetailPartner; small?: boolean }) {
  // A 48-point circle has no room for a whole name. The name is printed under it.
  const mark = small ? partner.short : retailerWordmark(partner);
  return (
    <Text
      numberOfLines={mark.includes("\n") ? 2 : 1}
      adjustsFontSizeToFit
      minimumFontScale={0.6}
      // The tile doesn't grow, and its name is under it.
      maxFontSizeMultiplier={1}
      testID={`wordmark-${partner.id}`}
      style={{ color: partner.accent, fontSize: small ? 15 : 13, lineHeight: small ? 20 : 16, fontWeight: "800", textAlign: "center" }}
    >
      {mark}
    </Text>
  );
}

const HOME_PARTNERS: RetailPartner[] = HOME_LINK_ORDER.map((id) => RETAIL_PARTNERS.find((p) => p.id === id)).filter(
  (p): p is RetailPartner => !!p,
);

/** One retailer tile: the store's name on white with a brand-tinted border. */
export function RetailLogoTile({
  partner,
  onPress,
  style,
}: { partner: RetailPartner; onPress?: () => void; style?: StyleProp<ViewStyle> }) {
  const soon = !partner.available;
  const large = useLargeText();
  // Four to a row leaves a large name a few letters. One to a row fits all of it.
  if (large) {
    return (
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole="button"
        accessibilityLabel={soon ? `${partner.name}, coming soon` : partner.name}
        accessibilityHint={soon ? "Opens the marketplace" : retailerSiteHint(partner.id)}
        className="w-full py-3 border-t border-line active:opacity-80"
        style={{ minHeight: 56, justifyContent: "center" }}
      >
        <Text variant="headline">{partner.name}</Text>
        {soon ? <Text variant="footnote">Coming soon</Text> : null}
      </Pressable>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={soon ? `${partner.name}, coming soon` : partner.name}
      accessibilityHint={soon ? "Opens the marketplace" : retailerSiteHint(partner.id)}
      className="w-[23%] items-center mb-3 active:opacity-80"
      style={style}
    >
      <View
        className="w-full aspect-square rounded-2xl bg-white items-center justify-center p-1"
        style={{ borderWidth: 1, borderColor: `${partner.accent}55`, opacity: soon ? 0.55 : 1 }}
      >
        <RetailMark partner={partner} />
      </View>
      <Text variant="caption" numberOfLines={1} adjustsFontSizeToFit style={{ marginTop: space[1], textAlign: "center" }}>
        {soon ? "Soon" : retailTileLabel(partner)}
      </Text>
    </Pressable>
  );
}

/**
 * The stores on Home. Linking a store account isn't open, so nothing here offers it.
 * A live tile opens that retailer's website. A coming-soon store opens the
 * marketplace tab, where it is listed under Coming soon. No account is linked
 * yet, so no tile shows a linked mark.
 */
export function RetailLinkCard({
  onSeeAll,
  onOpenStore,
  onOpenMarketplace,
}: {
  onSeeAll: () => void;
  onOpenStore: (id: string) => void;
  onOpenMarketplace: () => void;
}) {
  const colors = useColors();
  return (
    <Card>
      <SectionHeader
        title="Shop your stores"
        trailing={
          <Pressable onPress={onSeeAll} hitSlop={12} accessibilityRole="link" accessibilityLabel="See all">
            <Text variant="label" style={{ color: colors.primary }}>See all</Text>
          </Pressable>
        }
      />
      <Text variant="footnote" className="mt-1 mb-4">Each store opens on its own site, with its own delivery.</Text>

      <View className="flex-row flex-wrap">
        {HOME_PARTNERS.map((p, i) => (
          <RetailLogoTile
            key={p.id}
            partner={p}
            onPress={() => (p.available ? onOpenStore(p.id) : onOpenMarketplace())}
            style={{ marginRight: i % 4 === 3 ? 0 : "2.66%" }}
          />
        ))}
      </View>
    </Card>
  );
}
