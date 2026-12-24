/**
 * What this build shows. A closed feature has no way in from the app, and its
 * address goes back to Home.
 */
export const FEATURES: { referrals: boolean } = {
  /** Open this when the server can issue a code and apply its credit. Until then the $7 offer would be false. */
  referrals: false,
};
