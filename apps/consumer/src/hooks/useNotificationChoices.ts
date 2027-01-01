import { useCallback, useEffect, useRef, useState } from "react";
import { MUTABLE_EVENTS, type MutableEvent } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/store/session";

export type Choices = { status: "loading" } | { status: "error" } | { status: "ready"; muted: readonly MutableEvent[] };

/** Which laundry updates reach this person's phone. The switch moves at once, and moves back if it didn't save. */
export function useNotificationChoices() {
  const userId = useSession((s) => s.user?.id);
  const [choices, setChoices] = useState<Choices>({ status: "loading" });
  const [error, setError] = useState<string | null>(null);
  /** What the server has. Taps wait for each other, and each sends the latest. */
  const saved = useRef<readonly MutableEvent[]>([]);
  const wanted = useRef<readonly MutableEvent[]>([]);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const load = useCallback(async () => {
    if (!userId) return;
    setChoices({ status: "loading" });
    setError(null);
    const { data, error: failed } = await supabase.from("notification_choices").select("muted").eq("user_id", userId).maybeSingle();
    if (failed) return setChoices({ status: "error" });
    const row = (data as { muted?: string[] } | null)?.muted ?? [];
    saved.current = wanted.current = MUTABLE_EVENTS.filter((e) => row.includes(e));
    setChoices({ status: "ready", muted: saved.current });
  }, [userId]);
  useEffect(() => { void load(); }, [load]);

  /** One switch can cover a few updates. They go on or off together. */
  const toggle = useCallback((events: readonly MutableEvent[]) => {
    if (!userId) return queue.current;
    const next = events.every((e) => wanted.current.includes(e)) ? wanted.current.filter((e) => !events.includes(e)) : MUTABLE_EVENTS.filter((e) => wanted.current.includes(e) || events.includes(e));
    wanted.current = next;
    setError(null);
    setChoices({ status: "ready", muted: next });
    queue.current = queue.current.then(async () => {
      const send = wanted.current;
      if (send === saved.current) return;
      const { error: failed } = await supabase.from("notification_choices")
        .upsert({ user_id: userId, muted: send, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
      if (!failed) {
        saved.current = send;
        return;
      }
      wanted.current = saved.current;
      setChoices({ status: "ready", muted: saved.current });
      setError("That wasn't saved. Try again.");
    });
    return queue.current;
  }, [userId]);

  return { choices, error, toggle, reload: load };
}
