/**
 * The code printed on each hamper: "RPD 4K7Q 9M", white on black, with the same letters under the square.
 * Kept and sent as RPD4K7Q9M. Migration 0148's hamper_code() reads it the same way. Change both together.
 */
export const HAMPER_EXAMPLE = "RPD 4K7Q 9M";

/** Case, spaces, and dashes don't matter, and a code inside a web address is found. Null when it isn't one. */
export function hamperCode(raw: string): string | null {
  const upper = raw.toUpperCase(), bare = upper.replace(/[^0-9A-Z]/g, "");
  if (/^RPD[0-9A-Z]{6}$/.test(bare)) return bare;
  const inside = /(?:^|[^0-9A-Z])RPD[ _-]*([0-9A-Z]{4}[ _-]*[0-9A-Z]{2})(?![0-9A-Z])/.exec(upper);
  return inside ? `RPD${inside[1]!.replace(/[ _-]/g, "")}` : null;
}

/** As it's printed. */
export const showHamper = (code: string): string => `${code.slice(0, 3)} ${code.slice(3, 7)} ${code.slice(7)}`;
