import { clockLabel, relativeDayLabel } from "@rapidual/shared";
import { pickupQuote } from "@rapidual/utils";
import type { Job, JobDriver, OnDemandRules, OnDemandStatus, OnDemandTerms, ReturnMode } from "@/data/onDemand";

export const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
export const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;

/** The same ladder and the same fees the server charges. The server refuses if this is ever off by a cent. */
export function onDemandPrice(bags: number, terms: OnDemandTerms, returnMode: ReturnMode) {
  const bagCents = Math.round(pickupQuote(bags).total * 100);
  const tripCents = terms.tripFeeCents;
  const returnCents = returnMode === "on_demand" ? terms.tripFeeCents : 0;
  return { bagCents, tripCents, returnCents, nightCents: terms.nightFeeCents, totalCents: bagCents + tripCents + returnCents + terms.nightFeeCents };
}

/** Why "Pick up now" isn't open, and when it will be. */
export function closedText(status: Extract<OnDemandStatus, { open: false }>, now = new Date()): string {
  const day = status.opensAt ? relativeDayLabel(status.opensAt, now) : "";
  const again = status.opensAt ? ` It opens ${day === "Today" || day === "Tomorrow" ? day.toLowerCase() : day} at ${clockLabel(status.opensAt)}.` : "";
  switch (status.reason) {
    case "unpaid": return "Your last pickup still needs a payment. Settle that, and you can book again.";
    case "closed_date": return `We're closed today${status.closedFor ? ` for ${status.closedFor}` : ""}.${again}`;
    case "hours": return `Pick up now is closed at this hour.${again}`;
    default: return "Pick up now isn't in your area yet.";
  }
}

/** Straight-line miles. The app says "away", never minutes, until there's a real ETA. */
export function milesAway(a: { lat: number; lng: number }, b: { lat: number; lng: number }): string {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  const miles = 3959 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  return miles < 0.1 ? "Almost there" : `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi away`;
}

const minuteWord = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;
/** Without the rules, no number is guessed. */
export const cancelTerms = (rules: OnDemandRules | null) => (rules ? `Canceling is free until ${minuteWord(rules.cancelFreeMinutes)} after you get a driver.` : "If canceling ever costs something, you'll see how much first.");

export function liveCopy(job: Job, driver: JobDriver | null, rules: OnDemandRules | null = null): { title: string; body: string } {
  const name = driver?.firstName ?? "Your driver";
  switch (job.state) {
    case "requested": return { title: "Confirming your card", body: "We start looking for a driver as soon as it's confirmed." };
    case "offering": return { title: "Finding your driver", body: `We ask the best driver nearby first.${rules ? ` This can take up to ${minuteWord(rules.searchMinutes)}.` : ""}` };
    case "no_driver": return { title: "No drivers nearby right now", body: "Keep looking, or schedule a pickup instead. You haven't been charged." };
    case "accepted": return { title: `${name} is your driver`, body: "They have your address and are getting ready to leave." };
    case "en_route": return { title: `${name} is on the way`, body: "Have your bags ready." };
    case "arrived": return { title: `${driver ? name : "Your driver"} is here`, body: rules ? `They can wait ${minuteWord(rules.waitMinutes)}. After that, there's a waiting fee.` : "Bring your bags out. There's a fee if they wait too long." };
    case "canceled": return { title: "Pickup canceled", body: job.cancelFeeCents > 0 ? `The fee was ${usd(job.cancelFeeCents)}. It goes to your driver. The rest of your hold is on its way back.` : "You weren't charged. The hold on your card is on its way back." };
    case "expired": return { title: "This pickup ended", body: "You weren't charged. The hold on your card is on its way back." };
    default: return { title: "We have your bags", body: "Follow them from here." };
  }
}
