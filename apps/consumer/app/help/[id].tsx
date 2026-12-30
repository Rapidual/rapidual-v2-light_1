import { useCallback, useRef, useState } from "react";
import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { momentLabel } from "@rapidual/shared";
import { Button, Card, EmptyState, Input, ListGroup, ListRow, Screen, Text, useTheme } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { SupportCall } from "@/components/SupportCall";
import { useGoBack } from "@/hooks/useGoBack";
import { outcome } from "@/lib/haptics";
import { askHelp, changeGate, fetchHelp, newQuestionId, type HelpTopic, type OrderHelpInfo } from "@/lib/orderHelp";
import { Header } from "@/sameday/parts";

const FORM: Record<HelpTopic, { title: string; label: string; placeholder: string; button: string; done: string }> = {
  gate: { title: "New gate code", label: "Gate code", placeholder: "Like 4411#", button: "Send it to my driver", done: "Your driver has the new code." },
  laundry: { title: "About your laundry", label: "What would you like to know?", placeholder: "Like: was my blue shirt in there?", button: "Send", done: "We've got it. We'll answer here, and on your phone." },
  concierge: { title: "Message our concierge", label: "How can we help?", placeholder: "Anything about this order", button: "Send", done: "We've got it. We'll answer here, and on your phone." },
};
const TOPIC: Record<HelpTopic, string> = { gate: "Gate code", laundry: "Your laundry", concierge: "Concierge" };

/** Help for one order. It already knows which one, so nobody has to explain. A person answers. */
export default function OrderHelpScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const [info, setInfo] = useState<OrderHelpInfo | "old" | null | undefined>(undefined);
  const [topic, setTopic] = useState<HelpTopic | null>(null), [words, setWords] = useState(""), [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null), [said, setSaid] = useState<string | null>(null);
  const question = useRef(newQuestionId());
  const store = info && info !== "old" && info.store;
  const goBack = useGoBack(store ? `/shop/order/${id}` : `/track?id=${id}`);
  const load = useCallback(async () => { const found = await fetchHelp(id); setInfo((was) => found ?? (was && was !== "old" ? was : null)); }, [id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (!info || info === "old" || !info.on || !info.found) {
    return (
      <Screen>
        <Header title="Help" onBack={goBack} />
        {info === undefined || info === null ? <LoadState status={info === null ? "error" : "loading"} what="this order" onRetry={() => { setInfo(undefined); void load(); }} testID="ask" />
          : <EmptyState testID="ask-none" title={info !== "old" && info.on ? "That order isn't on your account" : "Call us, and we'll help"} action={{ label: "Go back", onPress: goBack }} />}
        <SupportCall />
      </Screen>
    );
  }
  const pick = (t: HelpTopic | null) => { setTopic(t); setWords(""); setProblem(null); setSaid(null); question.current = newQuestionId(); };
  if (topic) {
    const form = FORM[topic];
    const send = async () => {
      if (busy || words.trim().length < (topic === "gate" ? 1 : 2)) return;
      setBusy(true);
      const no = outcome(await (topic === "gate" ? changeGate(id, words) : askHelp(id, topic, words, question.current)));
      setBusy(false);
      setProblem(no);
      if (no) return;
      pick(null);
      setSaid(form.done);
      void load();
    };
    return (
      <Screen scroll>
        <Header title={form.title} onBack={() => pick(null)} />
        <View testID="ask-form">
          <Input label={form.label} value={words} onChangeText={setWords} placeholder={form.placeholder} maxLength={topic === "gate" ? 40 : 1000} multiline={topic !== "gate"} autoFocus autoCapitalize={topic === "gate" ? "characters" : "sentences"} autoCorrect={topic !== "gate"} testID="ask-words" />
          {topic === "gate" ? <Text variant="footnote" className="-mt-2 mb-4">Just for this order. Your saved address stays the same.</Text> : null}
          {problem ? <Text variant="body" className="text-danger mb-3" accessibilityRole="alert" testID="ask-problem">{problem}</Text> : null}
          <Button title={form.button} loading={busy} disabled={words.trim().length < (topic === "gate" ? 1 : 2)} onPress={() => void send()} testID="ask-send" />
        </View>
      </Screen>
    );
  }
  const icon = (name: keyof typeof Ionicons.glyphMap) => <Ionicons name={name} size={20} color={colors.ink2} />, more = <Ionicons name="chevron-forward" size={20} color={colors.ink3} />;
  return (
    <Screen scroll onRefresh={load}>
      <Header title="Help" onBack={goBack} />
      <View testID="ask-screen">
        <Text variant="body" className="mb-4">{`${info.store ? "Store order" : "Laundry order"} ${info.code}`}</Text>
        {said ? <Card className="mb-4 flex-row items-center" testID="ask-said"><Ionicons name="checkmark-circle" size={22} color={colors.primary} /><Text variant="headline" className="ml-2 flex-1" accessibilityRole="alert">{said}</Text></Card> : null}
        <ListGroup>
          {info.gate ? <ListRow testID="ask-gate" title="Update the gate code" icon={icon("keypad")} trailing={more} onPress={() => pick("gate")} /> : null}
          {info.store ? null : <ListRow testID="ask-laundry" title="Question about my laundry" icon={icon("shirt")} trailing={more} onPress={() => pick("laundry")} />}
          {info.items ? <ListRow testID="ask-item" title="Something's wrong with an item" icon={icon("bag-handle")} trailing={more} onPress={() => router.push(`/shop/report/${id}`)} /> : null}
          <ListRow testID="ask-concierge" title="Message our concierge" icon={icon("chatbubble-ellipses")} trailing={more} onPress={() => pick("concierge")} />
        </ListGroup>
        {info.asked.length > 0 ? (
          <>
            <Text variant="heading" accessibilityRole="header" className="mt-7 mb-3">What you asked</Text>
            {info.asked.map((a) => (
              <Card key={a.id} className="mb-3" testID={`asked-${a.id}`}>
                <Text variant="footnote">{`${TOPIC[a.topic]}, ${momentLabel(a.at)}`}</Text>
                <Text variant="body" className="mt-1">{a.text}</Text>
                {a.answer ? <View className="mt-3 pt-3 border-t border-line"><Text variant="footnote">Rapidual</Text><Text variant="body" className="mt-1">{a.answer}</Text></View>
                  : a.done ? null : <Text variant="footnote" className="mt-2">Someone will answer you here.</Text>}
              </Card>
            ))}
          </>
        ) : null}
        <SupportCall />
      </View>
    </Screen>
  );
}
