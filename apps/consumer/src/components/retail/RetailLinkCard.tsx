import { View, Pressable, Image, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Card, Text } from "@rapidual/ui";
import { colors } from "@/theme/tokens";
import { RETAIL_PARTNERS, type RetailPartner } from "@/mock/retail-partners";
import { RETAILER_LOGOS, HOME_LINK_ORDER } from "@/mock/retailer-logos";
import { useRetail } from "@/store/retail";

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
  const logo = RETAILER_LOGOS[partner.id];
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
        {logo ? (
          <Image source={logo} resizeMode="contain" style={{ width: "100%", height: "100%" }} accessibilityIgnoresInvertColors />
        ) : (
          <Text className="font-extrabold text-base" style={{ color: partner.accent }}>{partner.short}</Text>
        )}
        {linked ? (
          <View className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-success items-center justify-center">
            <Ionicons name="checkmark" size={12} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
      <Text variant="caption" className="mt-1 text-center text-[11px]" numberOfLines={1}>
        {soon ? "Soon" : partner.name}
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
      <View className="flex-row items-center justify-between">
        <Text variant="heading" className="text-base">Link Your Retail Accounts</Text>
        <Pressable onPress={onSeeAll} hitSlop={8} accessibilityRole="link">
          <Text variant="label" className="text-orange-400 font-bold">See all</Text>
        </Pressable>
      </View>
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
