import { DOCUMENTS, type ChecksMode, type CheckStatus, type DriverApplication } from "@/lib/driverApplication";

export interface CheckCopy { title: string; body: string; tone: "good" | "wait" | "stop"; action: "start" | "refresh" | null }

/** What an admin reads about a check. What it found is on Checkr, and never here. */
export function checkCopy(status: CheckStatus, mode: ChecksMode | null): CheckCopy {
  if (mode === null) return { title: "Background check", body: "We couldn't read the setting. Pull down to try again.", tone: "stop", action: null };
  if (mode === "off" && status !== "clear") return { title: "Background checks are off", body: "Nobody can be approved until Checkr is connected and turned on.", tone: "stop", action: null };
  switch (status) {
    case "not_started": return { title: "Not started", body: "Look over the photos first. Then Checkr asks them for their details and checks their record and driving history.", tone: "wait", action: "start" };
    case "invited": return { title: "Waiting for them", body: "They have a link from Checkr and haven't finished the form.", tone: "wait", action: "refresh" };
    case "pending": return { title: "Checkr is working on it", body: "We'll notify you when it's back.", tone: "wait", action: "refresh" };
    case "suspended": return { title: "Checkr needs something from them", body: "We told them to look for Checkr's email.", tone: "wait", action: "refresh" };
    case "clear": return { title: "Clear", body: "Background and driving record.", tone: "good", action: null };
    case "review": return { title: "Needs a look on Checkr", body: "Open Checkr and decide there. It sends the notices the law requires, and the answer shows up here.", tone: "stop", action: "refresh" };
    case "name_mismatch": return { title: "The names don't match", body: "The person Checkr checked isn't the name on this application. Ask them to fix the name, then check again.", tone: "stop", action: "refresh" };
    case "incomplete": return { title: "Part of it is missing", body: "Checkr finished without a full driving or background record. Open Checkr to see which part.", tone: "stop", action: "refresh" };
    case "not_cleared": return { title: "Turned down on Checkr", body: "Checkr has sent the notices. You can decline the application now.", tone: "stop", action: null };
    case "canceled": return { title: "The check stopped", body: "It expired or was canceled. You can start it again.", tone: "wait", action: "start" };
  }
}

/** The first thing that stops an approval, in words for the button. Null when it can be approved. The server checks all of this again. */
export function approvalBlock(a: DriverApplication, mode: ChecksMode | null, today: string): string | null {
  const ended = (day: string | null) => day === null || day <= today;
  if (ended(a.licenseExpires)) return "The license has expired";
  if (ended(a.insuranceExpires)) return "The insurance has expired";
  if (DOCUMENTS.some((d) => !a.documents[d.kind])) return "A photo is missing";
  if (mode === null || mode === "off") return "Background checks are off";
  if (a.backgroundCheck !== "clear" || a.testCheck !== (mode === "test")) return "Waiting on the background check";
  return null;
}
