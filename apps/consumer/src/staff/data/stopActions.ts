import { withTimeout } from "@rapidual/utils";
import { supabase } from "@/lib/supabase";
import { isNoSignal, type StopAction } from "@/staff/lib/outbox";
import { photoAt } from "@/staff/lib/photos";
import { saidWhy } from "@/lib/saidWhy";

/** Longer than this at a door feels broken. The action waits on the phone, and sending it twice is safe. */
export const SEND_TIMEOUT_MS = 8000;

export type Sent = { result: "sent" } | { result: "no_signal"; busy?: boolean } | { result: "refused"; message: string };

const SENT: Sent = { result: "sent" };
const NO_SIGNAL: Sent = { result: "no_signal" };
const refused = (message: string | undefined): Sent => ({ result: "refused", message: message || "That didn't save." });

type Failure = { message?: string; code?: string; status?: number | string; statusCode?: string };
const failed = (error: Failure, status?: number): Sent =>
  isNoSignal(error, status) ? { result: "no_signal", busy: (status ?? 0) >= 500 } : refused(saidWhy(error));

/** RLS refuses by matching no row, with no error. That is not a save. */
async function change(stopId: string, patch: Record<string, unknown>): Promise<Sent> {
  const { data, error, status } = await supabase.from("stops").update(patch).eq("id", stopId).select("id");
  if (error) return failed(error, status);
  return data && data.length > 0 ? SENT : refused("This stop isn't on your route anymore.");
}

async function sendPhoto(action: Extract<StopAction, { type: "photo" }>): Promise<Sent> {
  let bytes: ArrayBuffer;
  try {
    bytes = await (await fetch(photoAt(action.uri))).arrayBuffer();
  } catch {
    return refused("The photo is gone from this phone. Take another one.");
  }
  const upload = await supabase.storage.from("custody-photos").upload(action.path, bytes, { contentType: "image/jpeg" });
  // An earlier try got there and the answer was lost.
  const there = upload.error && /exists|duplicate/i.test(upload.error.message);
  if (upload.error && !there) return failed(upload.error as Failure);
  if (action.orderId && action.stage) {
    const row = { order_id: action.orderId, stage: action.stage, storage_path: action.path, captured_by: "driver" };
    const known = there ? await supabase.from("custody_photos").select("id").eq("storage_path", action.path).limit(1) : null;
    if (known?.error) return failed(known.error, known.status);
    if (!known?.data?.length) {
      const { error, status } = await supabase.from("custody_photos").insert(row);
      if (error) return failed(error, status);
    }
  }
  return change(action.stopId, { proof_photo_path: action.path });
}

async function send(action: StopAction): Promise<Sent> {
  switch (action.type) {
    case "scan": {
      const { error, status } = await supabase.from("stop_scans").insert({ stop_id: action.stopId, tag_id: action.tag.trim() });
      // Already scanned is scanned.
      return !error || error.code === "23505" ? SENT : failed(error, status);
    }
    case "load": {
      const { error, status } = await supabase.rpc("load_bag", { p_tag: action.tag.trim() });
      return error ? failed(error, status) : SENT;
    }
    case "start": return change(action.stopId, { status: "enroute" });
    case "complete": return change(action.stopId, { status: "completed" });
    case "problem": return change(action.stopId, { status: "exception", exception: action.exception, exception_note: action.note });
    case "photo": return sendPhoto(action);
  }
}

/**
 * Sends one action as this driver. A sign-in that can't refresh would go out as nobody,
 * and the server would answer "not your stop", so that counts as no signal.
 */
export async function sendAction(userId: string, action: StopAction): Promise<Sent> {
  const attempt = async (): Promise<Sent> => {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id === userId ? send(action) : NO_SIGNAL;
  };
  try {
    // A photo on a weak connection takes longer than a tap.
    return await withTimeout(attempt(), action.type === "photo" ? SEND_TIMEOUT_MS * 4 : SEND_TIMEOUT_MS);
  } catch {
    return NO_SIGNAL;
  }
}
