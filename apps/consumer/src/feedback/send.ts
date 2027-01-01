import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { Dimensions, Platform } from "react-native";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { saidWhy } from "@/lib/saidWhy";
import { supabase } from "@/lib/supabase";
import { useOnline } from "@/store/online";
import { trail } from "./trail";

export type FeedbackKind = "problem" | "idea" | "praise";

export interface Note {
  id: string;
  kind: FeedbackKind;
  message: string;
  screen: string;
  /** A picture of the screen, still on this phone. */
  photo: string | null;
  context: Record<string, unknown>;
}

interface FeedbackState {
  open: boolean;
  /** Made up on this phone. It isn't tied to the phone or the person. */
  install: string | null;
  /** Written with no signal. Sent when there is one. */
  waiting: Note[];
}

export const useFeedback = create<FeedbackState>()(persist((): FeedbackState => ({ open: false, install: null, waiting: [] }), {
  name: "rapidual.feedback", version: 1, storage: createJSONStorage(() => AsyncStorage),
}));

/** Never in the App Store build. In a test build, the server decides. */
export const FEEDBACK_BUILD = (Constants.expoConfig?.extra as { sentryEnvironment?: string } | undefined)?.sentryEnvironment !== "production";

export async function refreshFeedbackOpen(): Promise<void> {
  if (!FEEDBACK_BUILD) return;
  try {
    const { data, error, status } = await supabase.rpc("feedback_open");
    // An older server doesn't have it, and that's off. No answer at all changes nothing.
    if (!error || status === 404) useFeedback.setState({ open: !error && data === true });
  } catch {
    // No signal. Keep what we had.
  }
}

export function describe(): Record<string, unknown> {
  const { width, height } = Dimensions.get("window");
  const { before, errors } = trail();
  return {
    version: Constants.expoConfig?.version ?? null,
    build: Constants.nativeBuildVersion ?? null,
    os: `${Platform.OS === "ios" ? "iOS" : Platform.OS} ${String(Platform.Version ?? "")}`.trim(),
    device: `${Math.round(width)} by ${Math.round(height)}, text ${Dimensions.get("window").fontScale.toFixed(2)}`,
    online: useOnline.getState().online,
    trail: before,
    errors,
  };
}

async function upload(note: Note): Promise<string | null> {
  if (!note.photo) return null;
  const { data: { session } } = await supabase.auth.getSession();
  // Only someone signed in has a folder to put it in.
  if (!session) return null;
  const path = `${session.user.id}/${note.id}.jpg`;
  const bytes = await (await fetch(note.photo)).arrayBuffer();
  const { error } = await supabase.storage.from("feedback-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  // Already there from a try that didn't finish.
  return error && !/exist|duplicate/i.test(error.message) ? null : path;
}

type Sent = { ok: true } | { ok: false; later: boolean; message: string };

export async function sendNote(note: Note): Promise<Sent> {
  let install = useFeedback.getState().install;
  if (!install) { install = Crypto.randomUUID(); useFeedback.setState({ install }); }
  try {
    const photo = await upload(note).catch(() => null);
    const { error, status } = await supabase.rpc("send_feedback", {
      p_id: note.id, p_install: install, p_kind: note.kind, p_message: note.message, p_screen: note.screen, p_photo: photo, p_context: note.context,
    });
    if (!error) return { ok: true };
    // The server read it and said no. Trying again won't change that.
    if (status >= 400 && status < 500) return { ok: false, later: false, message: saidWhy(error, "That didn't send. Try again.") };
  } catch {
    // No signal.
  }
  return { ok: false, later: true, message: "" };
}

/** True when it's with us. False when it's saved here, and will go on its own. */
export async function submit(note: Note): Promise<{ sent: boolean; problem: string | null }> {
  const answer = await sendNote(note);
  if (answer.ok) return { sent: true, problem: null };
  if (!answer.later) return { sent: false, problem: answer.message };
  useFeedback.setState((s) => ({ waiting: [...s.waiting.filter((n) => n.id !== note.id), note].slice(-20) }));
  return { sent: false, problem: null };
}

let flushing = false;
export async function flushFeedback(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    for (const note of useFeedback.getState().waiting) {
      const answer = await sendNote(note);
      if (!answer.ok && answer.later) return;
      useFeedback.setState((s) => ({ waiting: s.waiting.filter((n) => n.id !== note.id) }));
    }
  } finally {
    flushing = false;
  }
}
