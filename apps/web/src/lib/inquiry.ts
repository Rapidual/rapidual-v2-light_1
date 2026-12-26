import { isInServiceArea, normalizeZip } from "@rapidual/shared";

export interface RetailerInquiry {
  storeName: string;
  contactName: string;
  email: string;
  phone: string;
  zip: string;
  message: string;
}

export interface InquiryErrors {
  storeName?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  zip?: string;
  message?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function digitsPhone(value: string): string {
  return value.replace(/\D/g, "").slice(-10);
}

export function validateInquiry(input: Partial<RetailerInquiry>): { ok: true; value: RetailerInquiry } | { ok: false; errors: InquiryErrors } {
  const storeName = (input.storeName ?? "").trim();
  const contactName = (input.contactName ?? "").trim();
  const email = (input.email ?? "").trim();
  const phone = digitsPhone(input.phone ?? "");
  const zipRaw = (input.zip ?? "").trim();
  const zip = normalizeZip(zipRaw);
  const message = (input.message ?? "").trim();
  const errors: InquiryErrors = {};

  if (storeName.length < 2 || storeName.length > 80) errors.storeName = "Enter the store name.";
  if (contactName.length < 2 || contactName.length > 120) errors.contactName = "Enter a contact name.";
  if (!EMAIL.test(email) || email.length > 120) errors.email = "Enter a valid email.";
  if (phone.length !== 10) errors.phone = "Enter a 10-digit US phone number.";
  if (!zip) errors.zip = "Enter a 5-digit ZIP.";
  else if (!isInServiceArea(zip)) errors.zip = "That ZIP is outside the Orange County pilot.";
  if (message.length > 1000) errors.message = "Keep the note under 1,000 characters.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { storeName, contactName, email, phone, zip: zip!, message } };
}

export function inquiryMailto(inquiry: RetailerInquiry, supportEmail: string): string {
  const subject = encodeURIComponent(`Rapidual retailer inquiry: ${inquiry.storeName}`);
  const body = encodeURIComponent(
    [
      `Store: ${inquiry.storeName}`,
      `Contact: ${inquiry.contactName}`,
      `Email: ${inquiry.email}`,
      `Phone: ${inquiry.phone}`,
      `ZIP: ${inquiry.zip}`,
      inquiry.message ? `Note: ${inquiry.message}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  return `mailto:${supportEmail}?subject=${subject}&body=${body}`;
}
