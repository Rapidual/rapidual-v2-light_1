/**
 * How to reach Rapidual, for every screen. Founder decision, December 23, 2026.
 * To change one, change it here. The dialer and mail links are built from these.
 */
export const SUPPORT_PHONE = "(714) 321-1421";
/** When someone answers. Founder decision, December 24, 2026. */
export const SUPPORT_HOURS = "8 AM to 8 PM, every day";
export const SUPPORT_EMAIL = "thomas@rapidual.com";

/** Opens the phone's dialer with the number filled in. The customer still presses call. */
export const SUPPORT_TEL_URL = `tel:+1${SUPPORT_PHONE.replace(/\D/g, "")}`;
export const SUPPORT_MAIL_URL = `mailto:${SUPPORT_EMAIL}`;
