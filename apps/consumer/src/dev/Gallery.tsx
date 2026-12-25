import { useState, type ReactNode } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  Badge, Button, Card, ConfirmSheet, Divider, EmptyState, EtaText, Input, ListGroup, ListRow, PriceText, Screen, Skeleton, StatusChip, Stepper, SwitchRow,
  Text, ThemeProvider, darkColors, lightColors, typeScale, useTheme,
} from "@rapidual/ui";
import { ShopHeader } from "@/components/shop/ShopParts";
import { useGoBack } from "@/hooks/useGoBack";
import { failure, success, tick } from "@/lib/haptics";
import { Pills } from "@/partner/parts";
import { SwipeToConfirm } from "@/staff/components/SwipeToConfirm";

function Part({ title, children }: { title: string; children: ReactNode }) {
  return <View className="mb-8"><Text variant="title2" accessibilityRole="header" className="mb-3">{title}</Text>{children}</View>;
}
const VARIANTS = (Object.keys(typeScale) as (keyof typeof typeScale)[]);

/** Every shared part, live. Development builds only: `app/gallery.tsx` leaves it out of the real app. */
export default function Gallery() {
  const goBack = useGoBack("/(tabs)/profile");
  const phone = useTheme();
  const [look, setLook] = useState<"light" | "dark" | "driver">(phone.scheme === "dark" ? "dark" : "light");
  return (
    <ThemeProvider scheme={look === "light" ? "light" : "dark"} roomy={look === "driver"}>
      <Parts look={look} setLook={setLook} goBack={goBack} />
    </ThemeProvider>
  );
}

function Parts({ look, setLook, goBack }: { look: "light" | "dark" | "driver"; setLook: (l: "light" | "dark" | "driver") => void; goBack: () => void }) {
  const { colors } = useTheme();
  const [on, setOn] = useState(true);
  const [count, setCount] = useState(2);
  const [text, setText] = useState("");
  const [asking, setAsking] = useState(false);
  const nothing = () => undefined;
  return (
    <Screen scroll>
      <View testID="gallery-screen" style={{ backgroundColor: colors.bg }}>
        <ShopHeader title="Parts" onBack={goBack} />
        <Pills label="Look" options={[{ key: "light", label: "Light" }, { key: "dark", label: "Dark" }, { key: "driver", label: "Driver" }]} selected={look} onSelect={(k) => setLook(k as typeof look)} testID="gallery-look" className="mb-8" />

        <Part title="Color">
          <View className="flex-row flex-wrap" style={{ gap: 12 }}>
            {(Object.keys(lightColors) as (keyof typeof lightColors)[]).map((name) => (
              <View key={name} style={{ width: 96 }}>
                <View style={{ height: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: (look === "light" ? lightColors : darkColors)[name] }} />
                <Text variant="caption" className="mt-1">{name}</Text>
              </View>
            ))}
          </View>
        </Part>
        <Part title="Type">{VARIANTS.map((v) => <Text key={v} variant={v}>{v}</Text>)}<PriceText variant="title2">$5.50</PriceText><EtaText>8 min</EtaText></Part>
        <Part title="Buttons">
          {(["primary", "secondary", "ghost", "destructive"] as const).map((v) => <Button key={v} title={v} variant={v} className="mb-2" onPress={nothing} />)}
          <Button title="Loading" loading className="mb-2" onPress={nothing} />
          <Button title="Off" disabled className="mb-2" onPress={nothing} />
          <Button title="Smaller" size="md" variant="secondary" onPress={nothing} />
          <View className="mt-4"><SwipeToConfirm label="Swipe to confirm" onConfirm={nothing} /></View>
        </Part>
        <Part title="Fields">
          <Input label="A field" value={text} onChangeText={setText} />
          <Input label="With a problem" value={text} onChangeText={setText} error="Say what to fix" />
          <Card className="mb-4"><SwitchRow on={on} label="A switch" detail="What it does" testID="gallery-switch" onPress={() => setOn(!on)} /></Card>
          <Stepper value={count} min={1} max={5} onChange={setCount} label="How many" testID="gallery-count" />
        </Part>
        <Part title="Labels">
          <View className="flex-row flex-wrap" style={{ gap: 8 }}>
            {(["neutral", "primary", "accent", "danger"] as const).map((t) => <StatusChip key={t} label={t} tone={t} />)}
            {(["navy", "orange", "danger"] as const).map((t) => <Badge key={t} label={t} tone={t} />)}
          </View>
          <Divider label="or" />
        </Part>
        <Part title="Cards and rows">
          <Card className="mb-3"><Text variant="headline">A card</Text></Card>
          <Card elevated className="mb-3"><Text variant="headline">A raised card</Text></Card>
          <ListGroup><ListRow title="A row" detail="With a note" value="Value" /><ListRow title="One that opens" trailing={<Ionicons name="chevron-forward" size={18} color={colors.ink3} />} onPress={nothing} /></ListGroup>
        </Part>
        <Part title="Loading, empty, and broken">
          <Skeleton label="An example of loading" className="mb-3" />
          <EmptyState title="Nothing here yet" body="Say what to do next." action={{ label: "Do it", onPress: nothing }} className="mb-3" />
          <EmptyState tone="problem" title="That didn't load" body="Check your connection and try again." action={{ label: "Try again", onPress: nothing }} />
        </Part>
        <Part title="Asking first">
          <Button title="Open the sheet" variant="secondary" onPress={() => setAsking(true)} testID="gallery-ask" />
          <ConfirmSheet open={asking} title="Cancel this?" body="Say what happens, and any fee." confirmLabel="Yes, cancel" cancelLabel="Keep it" destructive onConfirm={() => setAsking(false)} onCancel={() => setAsking(false)} />
        </Part>
        <Part title="Feel">
          <Button title="Tick" size="md" variant="secondary" className="mb-2" onPress={tick} />
          <Button title="Done" size="md" variant="secondary" className="mb-2" onPress={success} />
          <Button title="Problem" size="md" variant="secondary" onPress={failure} />
        </Part>
      </View>
    </Screen>
  );
}
