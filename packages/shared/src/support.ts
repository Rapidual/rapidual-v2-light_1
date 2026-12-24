/**
 * How to reach Rapidual, for every screen. Founder decision, December 23, 2026.
 * To change one, change it here. The dialer and mail links are built from these.
 */
export const SUPPORT_PHONE = "(714) 321-1421";
export const SUPPORT_EMAIL = "thomas@rapidual.com";

/** Opens the phone's dialer with the number filled in. The customer still presses call. */
export const SUPPORT_TEL_URL = `tel:+1${SUPPORT_PHONE.replace(/\D/g, "")}`;
export const SUPPORT_MAIL_URL = `mailto:${SUPPORT_EMAIL}`;
