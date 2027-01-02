import { isBagTag, parseScanPayload } from "@rapidual/washhq-ops";

/** USB and Bluetooth scanners type the tag, then Enter. */
export function readScannerSubmit(raw: string): { ok: true; tagId: string } | { ok: false; message: string } {
  const tagId = parseScanPayload(raw);
  if (!tagId) return { ok: false, message: "Scan a bag, or type the code under the square and press Enter." };
  if (!isBagTag(tagId)) return { ok: false, message: "That isn't a bag code. It looks like RPD 4K7Q 9M." };
  return { ok: true, tagId };
}
