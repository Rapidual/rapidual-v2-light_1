/**
 * The public legal pages, for both apps. Apple and Google also ask for the
 * privacy link in their store listings. Use the same one there.
 * To change a page's address, change it here.
 */
export const PRIVACY_URL = "https://rapidual.com/privacy";
export const TERMS_URL = "https://rapidual.com/terms";

export const LEGAL_LINKS = [
  { id: "privacy", label: "Privacy Policy", url: PRIVACY_URL },
  { id: "terms", label: "Terms of Service", url: TERMS_URL },
] as const;
