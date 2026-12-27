import { expect, it } from "vitest";
import { neighborCode } from "./neighborCode";

it("shows a real code, and nothing else someone puts in the link", () => {
  expect(neighborCode(" abc234 ")).toBe("ABC234");
  for (const bad of ["", "ABC23", "ABC2345", "ABCI23", "ABC<b>", "../../x"]) expect(neighborCode(bad)).toBeNull();
});
