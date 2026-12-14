import { View, Pressable, Image, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card, Text, space } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import { RETAIL_PARTNERS, type RetailPartner } from "@/mock/retail-partners";
import { RETAILER_LOGOS, HOME_LINK_ORDER } from "@/mock/retailer-logos";
import { useRetail } from "@/store/retail";
import { SectionHeader } from "@/components/home/SectionHeader";

const TILE_LABEL: Record<string, string> = {
  homedepot: "Home Depot",
  ulta: "ULTA",
  bedbathbeyond: "Bed Bath",
};

export function retailTileLabel(partner: RetailPartner): string {
  return TILE_LABEL[partner.id] ?? partner.name;
}

/** Logo image, or the ULTA wordmark when no asset exists. */
export function RetailMark({ partner }: { partner: RetailPartner }) {
  const logo = RETAILER_LOGOS[partner.id];
  if (logo) {
    return <Image source={logo} resizeMode="contain" style={{ width: "100%", height: "100%" }} accessibilityIgnoresInvertColors />;
  }
  return (
    <Text variant="caption" style={{ color: partner.accent }}>
      {partner.id === "ulta" ? "ULTA" : partner.short}
    </Text>
  );
}

const HOME_PARTNERS: RetailPartner[] = HOME_LINK_ORDER.map((id) => RETAIL_PARTNERS.find((p) => p.id === id)).filter(
  (p): p is RetailPartner => !!p,
);

/** One retailer tile: official logo on white, brand-tinted border, check when linked. */
export function RetailLogoTile({
  partner,
  linked,
  onPress,
  style,
}: { partner: RetailPartner; linked: boolean; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  const soon = !partner.available;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${partner.name}${soon ? ", coming soon" : linked ? ", linked" : ", not linked"}`}
      accessibilityHint={soon ? "Opens the marketplace" : `Opens the ${partner.name} store`}
      accessibilityState={{ selected: linked }}
      className="w-[23%] items-center mb-3 active:opacity-80"
      style={style}
    >
      <View
        className="w-full aspect-square rounded-2xl bg-white items-center justify-center p-1.5"
        style={{ borderWidth: linked ? 2 : 1, borderColor: linked ? colors.success : `${partner.accent}55`, opacity: soon ? 0.55 : 1 }}
      >
        <RetailMark partner={partner} />
        {linked ? (
          <View className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-success items-center justify-center">
            <Ionicons name="checkmark" size={12} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
      <Text variant="caption" numberOfLines={1} adjustsFontSizeToFit style={{ marginTop: space[1], textAlign: "center" }}>
        {soon ? "Soon" : retailTileLabel(partner)}
      </Text>
    </Pressable>
  );
}

/**
 * The original web app's "Link Your Retail Accounts" card, for Home.
 * A tile opens that store in the marketplace (/retailer/[id]); a coming-soon
 * store has no store page yet, so its tile opens the marketplace tab, where it
 * is listed under Coming soon. Linking itself lives on the See all screen.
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
  const linked = useRetail((s) => s.linked);
  const count = HOME_PARTNERS.filter((p) => linked[p.id]).length;

  return (
    <Card>
      <SectionHeader
        title="Link Your Retail Accounts"
        trailing={
          <Pressable onPress={onSeeAll} hitSlop={8} accessibilityRole="link" accessibilityLabel="See all">
            <Text variant="label" style={{ color: colors.primary }}>See all</Text>
          </Pressable>
        }
      />
      <Text className="text-success font-semibold mt-1">For Rapid Free Delivery</Text>
      <View className="h-px bg-navy-500 my-3" />
      <Text variant="label" className="mb-3">Available in your area now!</Text>

      <View className="flex-row flex-wrap">
        {HOME_PARTNERS.map((p, i) => (
          <RetailLogoTile
            key={p.id}
            partner={p}
            linked={!!linked[p.id]}
            onPress={() => (p.available ? onOpenStore(p.id) : onOpenMarketplace())}
            style={{ marginRight: i % 4 === 3 ? 0 : "2.66%" }}
          />
        ))}
      </View>

      <Text variant="caption" className="text-ink-muted">
        {count === 0 ? "Tap a store to shop it." : `${count} account${count === 1 ? "" : "s"} linked. Tap a store to shop it.`}
      </Text>
    </Card>
  );
}
