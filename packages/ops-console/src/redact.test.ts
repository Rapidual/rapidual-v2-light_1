import { describe, expect, it } from "vitest";
import { customerLabel, redactName, shortId } from "./redact.ts";

describe("redaction helpers", () => {
  it("keeps only a first name", () => {
    expect(redactName("Casey Nguyen")).toBe("Casey");
  });

  it("falls back to a short customer id", () => {
    expect(customerLabel(null, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")).toBe("Customer aaaaaaaa");
  });

  it("shortens ids for the board", () => {
    expect(shortId("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")).toBe("aaaaaaaa");
  });
});
