import { Alert, Linking } from "react-native";
import { SUPPORT_EMAIL, SUPPORT_MAIL_URL, SUPPORT_PHONE, SUPPORT_TEL_URL } from "@rapidual/shared";

/**
 * Opens the dialer, Mail, Maps, or a web page. A device that can't says what to use, and never does nothing:
 * an iPad has no dialer, and Mail may not be set up. Apple's reviewers often run an iPhone app on an iPad.
 */
export function reach(url: string, title: string, body: string): void {
  Linking.openURL(url).catch(() => Alert.alert(title, body));
}

const digits = (phone: string): string => phone.replace(/[^\d+]/g, "");
export const call = (phone: string, shown = phone): void => reach(`tel:${digits(phone)}`, "This device can't call", `Call ${shown} from a phone.`);
export const callSupport = (): void => reach(SUPPORT_TEL_URL, "This device can't call", `Call us from a phone at ${SUPPORT_PHONE}.`);
export const call911 = (): void => reach("tel:911", "This device can't call", "Call 911 from a phone.");
export const emailSupport = (): void => reach(SUPPORT_MAIL_URL, "Mail isn't set up here", `Write to us at ${SUPPORT_EMAIL}.`);
export const openPage = (url: string): void => reach(url, "That page didn't open", `Go to ${url.replace(/^https:\/\//, "")} in your browser.`);
