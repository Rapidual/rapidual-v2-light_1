/** A product photo from someone else's server: is the address one we'd ask, and is the picture one we'd show? */
export interface PhotoSize { width: number; height: number }

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47];
/** From the file itself, not from what the server called it. Null when it isn't a JPEG or PNG. */
export function photoSize(b: Uint8Array): PhotoSize | null {
  const u16 = (at: number) => (b[at]! << 8) | b[at + 1]!;
  if (PNG_HEAD.every((v, i) => b[i] === v) && b.length >= 24) return { width: u16(16) * 65536 + u16(18), height: u16(20) * 65536 + u16(22) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2, turned = false;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    const m = b[at + 1]!;
    if (m === 0xff) { at += 1; continue; }
    // A phone's photo can be on its side, with a note to turn it.
    if (m === 0xe1 && String.fromCharCode(...b.subarray(at + 4, at + 8)) === "Exif") {
      const t = at + 10, little = b[t] === 0x49, r = (o: number) => (little ? b[o]! | (b[o + 1]! << 8) : u16(o));
      const dir = t + (little ? r(t + 4) : u16(t + 6));
      for (let i = 0, n = dir + 2 < b.length ? r(dir) : 0; i < n && dir + 2 + i * 12 + 10 < b.length; i += 1) if (r(dir + 2 + i * 12) === 0x0112) turned = r(dir + 2 + i * 12 + 8) >= 5;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { const h = u16(at + 5), w = u16(at + 7); return turned ? { width: h, height: w } : { width: w, height: h }; }
    const length = u16(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

export const PHOTO_LEAST = 300, PHOTO_MOST_RATIO = 3, PHOTO_MOST_BYTES = 5 * 1024 * 1024;
/** Why a shopper shouldn't see it, or null. Every photo sits whole in the same white square, so it can be tall or wide, within reason. */
export function photoProblem(size: PhotoSize | null, bytes: number): string | null {
  if (!size || size.width < 1 || size.height < 1) return "The link isn't a JPEG or PNG photo.";
  if (bytes > PHOTO_MOST_BYTES) return "The photo is over 5 MB.";
  if (Math.max(size.width, size.height) < PHOTO_LEAST) return `The photo is too small: ${size.width} by ${size.height}.`;
  if (Math.max(size.width / size.height, size.height / size.width) > PHOTO_MOST_RATIO) return "The photo is a long strip, so it would look wrong in the grid.";
  return null;
}

const privateV4 = (ip: string): boolean => {
  const p = ip.split(".").map(Number), a = p[0] ?? 0, b = p[1] ?? 0;
  return p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255)) || a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
};
/** An address on the inside of a network, which nothing outside should reach through us. */
export function privateAddress(ip: string): boolean {
  if (ip.includes(".") && !ip.includes(":")) return privateV4(ip);
  const v6 = ip.toLowerCase(), mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6)?.[1];
  return mapped ? privateV4(mapped) : !/^[23][0-9a-f]{3}:/.test(v6);
}
/** An ordinary https address by name. No sign-ins, ports, bare numbers, or names from inside a network. */
export function safePhotoUrl(typed: string, base?: string): URL | null {
  let url: URL;
  try { url = new URL(typed, base); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
  return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]+$/.test(host) && !/(^|\.)(localhost|local|internal|lan|home|corp|arpa)$/.test(host) ? url : null;
}
