import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { Button, Input, ListGroup, Sheet, Text, ThemeProvider, useBarEnd, useLargeText, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { ProductPhoto, money } from "@/components/shop/ShopParts";
import { fetchSwapIdeas, type OrderItem, type SwapIdea } from "@/partner/data";

/** What to send when something is out. The closest things they sell come first. */
export function SwapPicker({ item, need, onPick, onClose }: { item: OrderItem; need: number; onPick: (idea: SwapIdea, qty: number) => void; onClose: () => void }) {
  const { scheme, roomy } = useTheme();
  const { height } = useWindowDimensions();
  const bottom = useBarEnd();
  const large = useLargeText();
  const [search, setSearch] = useState("");
  const [tries, setTries] = useState(0);
  const [ideas, setIdeas] = useState<SwapIdea[] | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    const wait = setTimeout(() => void fetchSwapIdeas(item.id, search).then((found) => { if (current) setIdeas(found ?? null); }), search ? 300 : 0);
    return () => { current = false; clearTimeout(wait); };
  }, [item.id, search, tries]);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {/* A modal is drawn outside the screen, so it needs the theme again. */}
      <ThemeProvider scheme={scheme} roomy={roomy}>
        <View style={{ flex: 1, justifyContent: "flex-end" }}>
          <Pressable style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.5)" }} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" testID="swap-outside" />
          <Sheet testID="swap-sheet">
            <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: height * 0.8 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: bottom }}>
              <Text variant="title2" accessibilityRole="header">Instead of {item.name}</Text>
              <Text variant="body" className="mt-1 mb-4">They pay {money(item.priceCents)} each at most. If yours costs less, they pay less.</Text>
              <Input accessibilityLabel="Search your products" placeholder="Search your products" value={search} onChangeText={setSearch} autoCorrect={false} testID="swap-search" />
              {!ideas ? <LoadState status={ideas === null ? "error" : "loading"} what="your products" testID="swap-ideas" onRetry={() => { setIdeas(undefined); setTries((n) => n + 1); }} />
                : ideas.length === 0 ? <Text variant="body" className="py-4" testID="swap-none">Nothing like that is in stock.</Text> : (
                  <ListGroup>
                    {ideas.map((p) => {
                      const qty = Math.min(need, p.stock ?? need), each = Math.min(p.priceCents, item.priceCents);
                      return (
                        <Pressable key={p.id} onPress={() => onPick(p, qty)} accessibilityRole="button" accessibilityLabel={`Send ${qty} ${p.name}. They pay ${money(each)} each`} testID={`idea-${p.id}`} className="flex-row items-center px-4 py-3 active:bg-surface-2" style={{ minHeight: 72 }}>
                          {large ? null : <View className="mr-3"><ProductPhoto url={p.imageUrl} size={48} /></View>}
                          <View className="flex-1">
                            <Text variant="headline">{p.name}</Text>
                            <Text variant="footnote" className="mt-0.5">{each < p.priceCents ? `${money(p.priceCents)}, they pay ${money(each)}` : money(p.priceCents)}{qty < need ? `. You have ${qty} of the ${need} missing` : ""}</Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </ListGroup>
                )}
              <Button title="Never mind" variant="ghost" className="mt-3" onPress={onClose} testID="swap-close" />
            </ScrollView>
          </Sheet>
        </View>
      </ThemeProvider>
    </Modal>
  );
}
