/**
 * The one support number for both apps. Founder decision, December 23, 2026.
 * To change it, change this line. The dialer link is built from it.
 */
export const SUPPORT_PHONE = "(714) 321-1421";

/** Opens the phone's dialer with the number filled in. The customer still presses call. */
export const SUPPORT_TEL_URL = `tel:+1${SUPPORT_PHONE.replace(/\D/g, "")}`;
