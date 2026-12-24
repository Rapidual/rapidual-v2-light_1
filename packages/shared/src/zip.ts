/**
 * US ZIP normalization. Returns the 5-digit form, or null when the value
 * is not a ZIP or ZIP+4. Callers that gate service must normalize first;
 * `isPilotZip` does not.
 */
export function normalizeZip(input: unknown): string | null {
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 0) return null;
    const text = String(input);
    return /^\d{5}$/.test(text) ? text : null;
  }
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  const zip4 = /^(\d{5})-(\d{4})$/.exec(trimmed);
  if (zip4?.[1]) return zip4[1];
  if (/^\d{5}$/.test(trimmed)) return trimmed;
  return null;
}
