export const NO_LAUNDRY_CARE = "We do the laundry, so the Shop doesn't sell laundry care.";

// What goes in the wash or the dryer. The name is enough, whatever aisle a store files it under.
const NAMES = [
  /\blaundry (detergent|pods?|pacs?|sheets?|strips?|soap|powder|liquid|booster|sanitizer|additive|bleach|beads?|scent|stain|starch)/,
  /\bfabric (softener|conditioner|enhancer)/, /\bdryer (sheets?|balls?|bars?)\b/, /\bscent booster/, /\bunstopables\b/, /\bin-wash\b/,
  /\b(wool|delicates) wash\b/, /\bwrinkle releas/, /\bspray starch\b/, /\bcolou?r catcher/,
  /\b(woolite|persil|dreft|purex|suavitel|zout|fels-naptha)\b/,
  /\btide (pods?|pacs?|pen|to go|liquid|powder|ultra|original|free|plus|hygienic|simply|evo|he)\b/,
  /\bgain (flings|original|moonlight|island|ultra|super)\b/, /\bdowny (ultra|april|light|infusions|rinse|wrinkle|free|nature)/,
  /\bsnuggle (plus|superfresh|blue|exhilarations)\b/, /\ball (free clear|mighty pacs|stainlifter)\b/,
];
const STAIN = /(\bstain (remover|stick|treater|fighter)|\boxiclean\b)/;
const STAIN_ELSEWHERE = /(carpet|rug|upholster|grout|toilet|tooth|teeth|dentur|wood|deck|concrete|coffee|dish)/;
const AISLE = /(laundry|fabric care|fabric softener|dryer sheet|stain remover|detergent)/;
// On the laundry aisle, and never used up in the wash.
const HARDWARE = /(basket|hamper|sorter|drying rack|clothesline|clothespin|ironing board|\birons?\b|steamer|lint roller|hanger|mesh bag|laundry bag|laundry room|storage|organiz|appliance|dryer vent|\bhoses?\b)/;
// A scent name on a trash bag is not laundry care. "Gain Original" is the scent, not the detergent.
const BAGS = /\b(trash|garbage) bags?\b/;

/**
 * Whether it's laundry care: detergent, pods, softener, dryer sheets, scent boosters, stain removers. Dish soap and dishwasher packs are fine.
 * The same rule is in scripts/same-day-upload-assets.mjs and private.laundry_care() in migration 0149. Change all three.
 */
export function isLaundryCare(name: string, detail?: string | null, category?: string | null): boolean {
  const n = `${name} ${detail ?? ""}`.toLowerCase(), c = (category ?? "").toLowerCase();
  const dishes = /dish/.test(n) || (/dish/.test(c) && !/laundry/.test(c));
  if (BAGS.test(n)) return false;
  return (NAMES.some((rule) => rule.test(n)) && !/dish/.test(n))
    || (STAIN.test(n) && !STAIN_ELSEWHERE.test(n))
    || (/detergent/.test(n) && !dishes)
    || (AISLE.test(c) && !dishes && !HARDWARE.test(`${n} ${c}`));
}
