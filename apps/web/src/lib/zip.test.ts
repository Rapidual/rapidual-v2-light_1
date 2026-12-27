import { describe, expect, it } from "vitest";
import { PILOT_ZIPS, checkPilotZip } from "./company";

describe("pilot ZIP checker", () => {
  it("uses the repo's 21 pilot ZIPs", () => {
    expect(PILOT_ZIPS).toHaveLength(21);
    expect(checkPilotZip("92660")).toMatchObject({ eligible: true, city: "Newport Beach", zip: "92660" });
    expect(checkPilotZip("92660-1234")).toMatchObject({ eligible: true, zip: "92660" });
    expect(checkPilotZip("92614")).toMatchObject({ eligible: true, city: "Irvine" });
  });

  it("rejects ZIPs outside the pilot, including PO-box ZIPs", () => {
    expect(checkPilotZip("92701").eligible).toBe(false);
    expect(checkPilotZip("92628").eligible).toBe(false);
    expect(checkPilotZip("92615").eligible).toBe(false);
    expect(checkPilotZip("90210").eligible).toBe(false);
    expect(checkPilotZip("not-a-zip").zip).toBeNull();
  });
});
