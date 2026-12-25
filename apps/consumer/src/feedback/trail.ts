import { redactSensitiveText } from "@rapidual/utils";

/**
 * Where someone just was, and what just broke, kept in memory for a feedback note.
 * Screens and error names only. Nothing anyone typed, and nothing is sent until they send it.
 */
const screens: string[] = [];
const errors: string[] = [];

/** `/order/3f2c…` is one screen whichever order it is. */
export const screenName = (path: string): string => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id").replace(/\?.*$/, "") || "/";

export function noteScreen(path: string): void {
  const name = screenName(path);
  if (screens[screens.length - 1] === name) return;
  screens.push(name);
  if (screens.length > 9) screens.shift();
}

export function noteError(error: unknown): void {
  const said = error instanceof Error ? `${error.name}: ${error.message}` : typeof error === "string" ? error : "Unknown error";
  // An address, an email, or a phone number in a message isn't ours to pass on.
  errors.push(redactSensitiveText(said, 180).replace(/\S+@\S+/g, "[email]").replace(/\+?\d[\d\s().-]{8,}\d/g, "[number]"));
  if (errors.length > 5) errors.shift();
}

/** The screens before this one, newest last. */
export const trail = (): { before: string[]; errors: string[] } => ({ before: screens.slice(0, -1), errors: [...errors] });
export const forgetTrail = (): void => { screens.length = 0; errors.length = 0; };
