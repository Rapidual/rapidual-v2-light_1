import { compareDays, daysBetween } from "./dates.ts";

export const COMPLIANCE_DOC_TYPES = ["drivers_license", "auto_insurance", "w9"] as const;
export type ComplianceDocType = (typeof COMPLIANCE_DOC_TYPES)[number];

export const COMPLIANCE_DOC_STATUSES = ["pending", "verified", "rejected", "expired"] as const;
export type ComplianceDocStatus = (typeof COMPLIANCE_DOC_STATUSES)[number];

export const BACKGROUND_CHECK_STATUSES = [
  "not_started",
  "invited",
  "pending",
  "suspended",
  "clear",
  "review",
  "name_mismatch",
  "incomplete",
  "not_cleared",
  "canceled",
] as const;
export type BackgroundCheckStatus = (typeof BACKGROUND_CHECK_STATUSES)[number];

export const EXPIRY_WARNING_DAYS = [30, 14, 7] as const;
export type ExpiryWarningDays = (typeof EXPIRY_WARNING_DAYS)[number];

export interface ComplianceDoc {
  docType: ComplianceDocType;
  status: ComplianceDocStatus;
  expiresAt: string | null;
  storagePath: string | null;
}

export interface BackgroundCheckRecord {
  status: BackgroundCheckStatus;
  checkrCandidateId: string | null;
  checkrReportId: string | null;
}

export interface ExpiryWarning {
  docType: ComplianceDocType;
  expiresAt: string;
  daysUntil: number;
  level: ExpiryWarningDays | "expired";
}

export interface DocumentCompliance {
  driverId: string;
  asOf: string;
  eligibleToDrive: boolean;
  canReceiveLiveOffers: boolean;
  enforcementEnabled: boolean;
  missing: ComplianceDocType[];
  unverified: ComplianceDocType[];
  expired: ComplianceDocType[];
  backgroundClear: boolean;
  warnings: ExpiryWarning[];
  reasons: string[];
}

function warningLevel(daysUntil: number): ExpiryWarning["level"] | null {
  if (daysUntil < 0) return "expired";
  if (daysUntil <= 7) return 7;
  if (daysUntil <= 14) return 14;
  if (daysUntil <= 30) return 30;
  return null;
}

function docExpired(doc: ComplianceDoc, asOf: string): boolean {
  if (doc.status === "expired") return true;
  if (!doc.expiresAt) return false;
  // Good through the last day, matching the existing license rule.
  return compareDays(doc.expiresAt, asOf) < 0;
}

export function evaluateDocuments(input: {
  driverId: string;
  asOf: string;
  docs: ComplianceDoc[];
  background: BackgroundCheckRecord | null;
  enforcementEnabled: boolean;
}): DocumentCompliance {
  if (!input.driverId.trim()) throw new Error("driverId is required");
  const byType = new Map(input.docs.map((doc) => [doc.docType, doc]));
  const missing: ComplianceDocType[] = [];
  const unverified: ComplianceDocType[] = [];
  const expired: ComplianceDocType[] = [];
  const warnings: ExpiryWarning[] = [];
  const reasons: string[] = [];

  for (const docType of COMPLIANCE_DOC_TYPES) {
    const doc = byType.get(docType);
    if (!doc) {
      missing.push(docType);
      reasons.push(`${docType} is missing`);
      continue;
    }
    if (docExpired(doc, input.asOf)) {
      expired.push(docType);
      reasons.push(`${docType} has ended`);
      if (doc.expiresAt) {
        warnings.push({
          docType,
          expiresAt: doc.expiresAt,
          daysUntil: daysBetween(input.asOf, doc.expiresAt),
          level: "expired",
        });
      }
      continue;
    }
    if (doc.status !== "verified") {
      unverified.push(docType);
      reasons.push(`${docType} is ${doc.status}`);
    }
    if (doc.expiresAt) {
      const daysUntil = daysBetween(input.asOf, doc.expiresAt);
      const level = warningLevel(daysUntil);
      if (level && level !== "expired") {
        warnings.push({ docType, expiresAt: doc.expiresAt, daysUntil, level });
      }
    }
  }

  const backgroundClear = input.background?.status === "clear";
  if (!input.background) reasons.push("background check is missing");
  else if (!backgroundClear) reasons.push(`background check is ${input.background.status}`);

  const eligibleToDrive = missing.length === 0 && unverified.length === 0 && expired.length === 0 && backgroundClear;
  const canReceiveLiveOffers = input.enforcementEnabled ? eligibleToDrive : true;

  return {
    driverId: input.driverId,
    asOf: input.asOf,
    eligibleToDrive,
    canReceiveLiveOffers,
    enforcementEnabled: input.enforcementEnabled,
    missing,
    unverified,
    expired,
    backgroundClear,
    warnings,
    reasons,
  };
}
