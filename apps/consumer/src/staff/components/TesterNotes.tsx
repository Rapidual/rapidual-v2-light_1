import { useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { momentLabel } from "@rapidual/shared";
import { Button, Card, Input, Skeleton, Text } from "@rapidual/ui";
import { failure, success } from "@/lib/haptics";
import { StaffPhoto } from "@/staff/components/StaffPhoto";
import { fetchNotes, resolveNote, type TesterNote } from "@/staff/data/feedback";
import { colors } from "@/staff/theme/tokens";

const KIND = {
  problem: { label: "Problem", icon: "bug-outline" },
  idea: { label: "Idea", icon: "bulb-outline" },
  praise: { label: "Praise", icon: "heart-outline" },
} as const;

/** Admin: what testers sent, newest first. */
export function TesterNotes({ resolved }: { resolved: boolean }) {
  const [notes, setNotes] = useState<TesterNote[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    const read = await fetchNotes(resolved);
    if (mine !== request.current) return;
    setProblem(read.ok ? null : read.message);
    if (read.ok) setNotes(read.notes);
  }, [resolved]);
  useFocusEffect(useCallback(() => { setNotes(null); void load(); return () => { request.current += 1; }; }, [load]));

  if (problem && !notes) {
    return (
      <View testID="notes-error">
        <Text variant="body" className="text-danger mb-4" accessibilityRole="alert">{problem}</Text>
        <Button title="Try again" variant="secondary" onPress={() => void load()} testID="notes-retry" />
      </View>
    );
  }
  if (!notes) return <Skeleton label="Loading feedback" testID="notes-loading" />;
  if (notes.length === 0) {
    return (
      <Card className="items-center py-10" testID="notes-empty">
        <Ionicons name="chatbubbles-outline" size={36} color={colors.ink3} />
        <Text variant="heading" className="mt-3">{resolved ? "Nothing resolved yet" : "No new feedback"}</Text>
        <Text variant="caption" className="mt-1 text-center">{resolved ? "Feedback you resolve shows here." : "What testers send shows here and in your notifications."}</Text>
      </Card>
    );
  }
  return notes.map((note) => <NoteCard key={note.id} note={note} resolved={resolved} onDone={() => setNotes((list) => list?.filter((n) => n.id !== note.id) ?? null)} />);
}

function NoteCard({ note, resolved, onDone }: { note: TesterNote; resolved: boolean; onDone: () => void }) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const move = async () => {
    setBusy(true);
    const failed = await resolveNote(note.id, !resolved, resolved ? "" : answer);
    setBusy(false);
    setProblem(failed);
    if (failed) { failure(); return; }
    success();
    onDone();
  };
  return (
    <Card className="mb-4" testID={`note-${note.id}`}>
      <View className="flex-row items-center">
        <Ionicons name={KIND[note.kind].icon} size={18} color={note.kind === "problem" ? colors.danger : colors.primary} />
        <Text variant="heading" className="ml-2">{KIND[note.kind].label}</Text>
      </View>
      <Text variant="caption" className="mt-1">{[note.name, momentLabel(note.createdAt)].join(" · ")}</Text>
      <Text variant="body" className="mt-3" selectable>{note.message}</Text>
      <Text variant="caption" className="mt-3">{["On " + note.screen, note.from].filter(Boolean).join(" · ")}</Text>
      {note.errors.length > 0 ? <Text variant="caption" className="mt-1" selectable testID="note-errors">Just before: {note.errors.join(" · ")}</Text> : null}
      {note.photoPath ? <StaffPhoto path={note.photoPath} bucket="feedback-photos" label="See their screen" alt="The tester's screen" /> : null}
      {note.answer ? <Text variant="body" className="mt-3 text-ink-2">You said: {note.answer}</Text> : null}
      {!resolved && note.canAnswer ? (
        <Input className="mt-4" label="Answer them (optional)" placeholder="Fixed in the next build" value={answer} onChangeText={setAnswer} multiline maxLength={500} testID={`note-answer-${note.id}`} />
      ) : null}
      {problem ? <Text variant="body" className="text-danger mt-2" accessibilityRole="alert">{problem}</Text> : null}
      <Button className="mt-2" title={resolved ? "Reopen" : answer.trim() ? "Send and resolve" : "Mark resolved"} variant={resolved ? "secondary" : "primary"} loading={busy} onPress={() => void move()} testID={`note-move-${note.id}`} />
    </Card>
  );
}
