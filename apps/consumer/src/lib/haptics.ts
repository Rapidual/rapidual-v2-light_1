import * as Haptics from "expo-haptics";

/** Feedback only. A phone without it must not stop the work. */
const quiet = (run: () => Promise<void>) => { void (async () => { try { await run(); } catch { /* No tap, and nothing else changes. */ } })(); };

export const tick = () => quiet(() => Haptics.selectionAsync());
export const success = () => quiet(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
export const failure = () => quiet(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
/** For an answer that's null when it worked, or what went wrong. The phone says which, and the answer passes through. */
export const outcome = <T extends string | null>(problem: T): T => { (problem === null ? success : failure)(); return problem; };
