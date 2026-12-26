import { describe, expect, it } from "vitest";
import { evaluateDocuments, type ComplianceDoc } from "./documents.ts";

const verified = (docType: ComplianceDoc["docType"], expiresAt: string | null): ComplianceDoc => ({
  docType,
  status: "verified",
  expiresAt,
  storagePath: `driver-documents/d1/${docType}.pdf`,
});

const clearCheck = { status: "clear" as const, checkrCandidateId: "candidate01", checkrReportId: "report0001" };

describe("document and expiry compliance", () => {
  it("lets a verified driver with a clear check receive offers when enforcement is on", () => {
    const result = evaluateDocuments({
      driverId: "d1",
      asOf: "2026-12-28",
      docs: [
        verified("drivers_license", "2027-06-15"),
        verified("auto_insurance", "2027-06-15"),
        verified("w9", null),
      ],
      background: clearCheck,
      enforcementEnabled: true,
    });
    expect(result.eligibleToDrive).toBe(true);
    expect(result.canReceiveLiveOffers).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it("flags 30, 14, and 7 day expiry warnings", () => {
    const result = evaluateDocuments({
      driverId: "d1",
      asOf: "2026-12-28",
      docs: [
        verified("drivers_license", "2027-01-27"),
        verified("auto_insurance", "2027-01-11"),
        verified("w9", null),
      ],
      background: clearCheck,
      enforcementEnabled: true,
    });
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ docType: "drivers_license", daysUntil: 30, level: 30 }),
      expect.objectContaining({ docType: "auto_insurance", daysUntil: 14, level: 14 }),
    ]));

    const week = evaluateDocuments({
      driverId: "d1",
      asOf: "2026-12-28",
      docs: [
        verified("drivers_license", "2027-01-04"),
        verified("auto_insurance", "2027-06-15"),
        verified("w9", null),
      ],
      background: clearCheck,
      enforcementEnabled: true,
    });
    expect(week.warnings).toEqual([
      expect.objectContaining({ docType: "drivers_license", daysUntil: 7, level: 7 }),
    ]);
  });

  it("blocks live offers for an expired license when enforcement is on", () => {
    const result = evaluateDocuments({
      driverId: "d1",
      asOf: "2026-12-28",
      docs: [
        verified("drivers_license", "2026-12-27"),
        verified("auto_insurance", "2027-06-15"),
        verified("w9", null),
      ],
      background: clearCheck,
      enforcementEnabled: true,
    });
    expect(result.eligibleToDrive).toBe(false);
    expect(result.canReceiveLiveOffers).toBe(false);
    expect(result.expired).toContain("drivers_license");
  });

  it("blocks live offers for an unverified W-9 or a check that is not clear", () => {
    const pendingW9 = evaluateDocuments({
      driverId: "d1",
      asOf: "2026-12-28",
      docs: [
        verified("drivers_license", "2027-06-15"),
        verified("auto_insurance", "2027-06-15"),
        { docType: "w9", status: "pending", expiresAt: null, storagePath: "driver-documents/d1/w9.pdf" },
      ],
      background: clearCheck,
      enforcementEnabled: true,
    });
    expect(pendingW9.canReceiveLiveOffers).toBe(false);

    const review = evaluateDocuments({
      driverId: "d1",
      asOf: "2026-12-28",
      docs: [
        verified("drivers_license", "2027-06-15"),
        verified("auto_insurance", "2027-06-15"),
        verified("w9", null),
      ],
      background: { status: "review", checkrCandidateId: "candidate01", checkrReportId: "report0001" },
      enforcementEnabled: true,
    });
    expect(review.eligibleToDrive).toBe(false);
    expect(review.canReceiveLiveOffers).toBe(false);
  });

  it("still reports the gate while enforcement is off, and does not block offers", () => {
    const result = evaluateDocuments({
      driverId: "d1",
      asOf: "2026-12-28",
      docs: [],
      background: null,
      enforcementEnabled: false,
    });
    expect(result.eligibleToDrive).toBe(false);
    expect(result.canReceiveLiveOffers).toBe(true);
  });
});
