import type { ManifestStop } from "@rapidual/shared";

/** On the driver's route: accepted, already under way, or finished, even if the acceptance was never recorded. */
export const isAccepted = (s: ManifestStop): boolean =>
  s.status === "done" || Boolean(s.acceptedAt) || (s.stopStatus !== undefined && s.stopStatus !== "pending");
