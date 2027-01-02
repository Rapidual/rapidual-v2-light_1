import { showHamper } from "@rapidual/shared";

/** What's printed on the bag in front of them. Its order's tag until a hamper is scanned. */
export const bagName = (bag: { tagId: string; hamper?: string | null }): string => (bag.hamper ? showHamper(bag.hamper) : bag.tagId);
