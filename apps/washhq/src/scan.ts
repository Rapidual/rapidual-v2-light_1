import { isBagTag, parseScanPayload } from "@rapidual/washhq-ops";

/** USB and Bluetooth scanners type the tag, then Enter. */
export function readScannerSubmit(raw: string): { ok: true; tagId: string } | { ok: false; message: string } {
  const tagId = parseScanPayload(raw);
  if (!tagId) return { ok: false, message: "Scan a bag, or type the tag and press Enter." };
  if (!isBagTag(tagId)) return { ok: false, message: "That is not a Rapidual bag tag." };
  return { ok: true, tagId };
}
