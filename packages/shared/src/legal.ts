/**
 * The public legal and help pages. Apple also asks for the privacy and support
 * links in the store listing. Use the same ones there. All three must load, or Apple rejects the app.
 * To change a page's address, change it here.
 */
export const PRIVACY_URL = "https://rapidual.com/privacy";
export const TERMS_URL = "https://rapidual.com/terms";
export const SUPPORT_URL = "https://rapidual.com/support";

export const LEGAL_LINKS = [
  { id: "privacy", label: "Privacy Policy", url: PRIVACY_URL },
  { id: "terms", label: "Terms of Service", url: TERMS_URL },
  { id: "support", label: "Help and Support", url: SUPPORT_URL },
] as const;
