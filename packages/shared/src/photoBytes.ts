/**
 * Takes the private parts out of a photo before it's made public. Phones write where a
 * photo was taken, when, and on what, into the file. The picture itself isn't touched.
 *
 * A JPEG keeps its color profile, and which way is up. Those change how it looks.
 */
export interface CleanPhoto { bytes: Uint8Array; type: "image/jpeg" | "image/png" }

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The parts of a PNG that draw the picture. Everything else is notes. */
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT"]);
const u16 = (b: Uint8Array, at: number, little = false) => (little ? b[at]! | (b[at + 1]! << 8) : (b[at]! << 8) | b[at + 1]!);
const u32 = (b: Uint8Array, at: number, little = false) => (little ? u16(b, at, true) + u16(b, at + 2, true) * 65536 : u16(b, at) * 65536 + u16(b, at + 2));
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** 1 is upright. 2 to 8 are the turns and flips a camera records instead of moving the pixels. */
function orientation(exif: Uint8Array): number {
  const at = 6;
  if (exif.length < at + 14 || ascii(exif, 0, 4) !== "Exif") return 1;
  const little = ascii(exif, at, 2) === "II";
  const dir = at + u32(exif, at + 4, little);
  if (dir + 2 > exif.length) return 1;
  for (let i = 0, n = u16(exif, dir, little); i < n; i += 1) {
    const e = dir + 2 + i * 12;
    if (e + 12 > exif.length) return 1;
    if (u16(exif, e, little) === 0x0112) {
      const v = u16(exif, e + 8, little);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

/** An Exif block that says which way is up, and nothing else. */
const upright = (turn: number) => Uint8Array.from([
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8,
  0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0,
]);

/** It has to come first. */
const isJfif = (section: Uint8Array) => section[1] === 0xe0;

function cleanJpeg(b: Uint8Array): Uint8Array | null {
  const kept: Uint8Array[] = [];
  let turn = 1;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    // Fill bytes are allowed between sections.
    if (marker === 0xff) { at += 1; continue; }
    const end = at + 2 + u16(b, at + 2);
    if (end < at + 4 || end > b.length) return null;
    if (marker === 0xe1) {
      const found = orientation(b.subarray(at + 4, end));
      if (found !== 1) turn = found;
    }
    const color = (marker === 0xe2 && ascii(b, at + 4, 11) === "ICC_PROFILE") || marker === 0xee || (marker === 0xe0 && ascii(b, at + 4, 4) === "JFIF");
    const note = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    if (!note || color) kept.push(b.subarray(at, end));
    // The picture starts here. Anything after its end, like a second full-size copy, goes.
    if (marker === 0xda) {
      const stop = endOfPicture(b, end);
      if (stop === null) return null;
      return join([Uint8Array.from([0xff, 0xd8]), ...kept.filter(isJfif), ...(turn === 1 ? [] : [upright(turn)]), ...kept.filter((k) => !isJfif(k)), b.subarray(end, stop)]);
    }
    at = end;
  }
  return null;
}

/** Just past the end marker. A progressive photo has more sections between its scans. */
function endOfPicture(b: Uint8Array, from: number): number | null {
  let at = from;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) { at += 1; continue; }
    const m = b[at + 1]!;
    if (m === 0xd9) return at + 2;
    if (m === 0 || (m >= 0xd0 && m <= 0xd7)) at += 2;
    else if (m === 0xff) at += 1;
    // Notes don't belong between scans, so a photo with them there isn't one we send.
    else if ((m >= 0xe0 && m <= 0xef) || m === 0xfe || at + 4 > b.length) return null;
    else at += 2 + u16(b, at + 2);
  }
  return null;
}

function cleanPng(b: Uint8Array): Uint8Array | null {
  const kept = [b.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= b.length) {
    const end = at + 12 + u32(b, at);
    if (end > b.length) return null;
    const kind = ascii(b, at + 4, 4);
    if (PNG_KEEP.has(kind)) kept.push(b.subarray(at, end));
    if (kind === "IEND") return join(kept);
    at = end;
  }
  return null;
}

/** Null when it isn't a whole JPEG or PNG. Then it isn't sent. */
export function cleanPhoto(b: Uint8Array): CleanPhoto | null {
  if (b[0] === 0xff && b[1] === 0xd8) {
    const bytes = cleanJpeg(b);
    return bytes && { bytes, type: "image/jpeg" };
  }
  if (PNG.every((v, i) => b[i] === v)) {
    const bytes = cleanPng(b);
    return bytes && { bytes, type: "image/png" };
  }
  return null;
}
