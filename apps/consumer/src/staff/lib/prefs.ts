import type { LaundryPreferences } from "@rapidual/shared";

const DET: Record<LaundryPreferences["detergent"], string> = {
  standard: "Standard", hypoallergenic: "Hypoallergenic", eco: "Eco", scent_free: "Scent-free",
};
const FOLD: Record<LaundryPreferences["fold"], string> = {
  standard: "Standard fold", hang_dry: "Hang-dry", kondo: "KonMari", ranger_roll: "Ranger roll",
};
const TEMP: Record<LaundryPreferences["waterTemp"], string> = { cold: "Cold", warm: "Warm", hot: "Hot" };

/** Only what the customer chose. An old order can have none, and an empty chip told the driver nothing. */
export function labelOfPrefs(p: Partial<LaundryPreferences>): string[] {
  const out = [
    p.detergent && DET[p.detergent] ? `${DET[p.detergent]} detergent` : "",
    p.waterTemp && TEMP[p.waterTemp] ? `${TEMP[p.waterTemp]} water` : "",
    p.fold ? FOLD[p.fold] ?? "" : "",
  ].filter(Boolean);
  if (p.separateDelicates) out.push("Separate delicates");
  if (p.starchShirts) out.push("Starch shirts");
  return out;
}
