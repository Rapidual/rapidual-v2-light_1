import { describe, expect, it } from "vitest";
import { HAMPER_EXAMPLE, hamperCode, showHamper } from "./hamper";

describe("the code on a hamper", () => {
  it.each(["RPD 4K7Q 9M", "rpd 4k7q 9m", "RPD-4K7Q-9M", " rpd4k7q9m ", "RPD–4K7Q—9M", "R P D 4 K 7 Q 9 M", "https://rapidual.com/b/RPD-4K7Q-9M", "https://rapidual.com/b?c=rpd4k7q9m&x=1", "RPD 4K7Q 9M\n"])("reads %j", (raw) => {
    expect(hamperCode(raw)).toBe("RPD4K7Q9M");
  });
  it.each(["RPL-7KQ4WMXR-B1", "RPD 4K7Q", "RPD 4K7Q 9MX", "4K7Q 9M", "SKU123", "https://example.com", ""])("leaves %j alone", (raw) => {
    expect(hamperCode(raw)).toBeNull();
  });
  it("shows it the way it's printed", () => { expect(showHamper(hamperCode(HAMPER_EXAMPLE)!)).toBe(HAMPER_EXAMPLE); });
});
