import { describe, expect, it } from "vitest";
import { darkColors, lightColors } from "./tokens";

describe("locked brand tokens", () => {
  it("uses navy primary, pressed navy, and yellow accent in light mode", () => {
    expect(lightColors.primary).toBe("#1B365D");
    expect(lightColors.primaryPressed).toBe("#162B4A");
    expect(lightColors.onPrimary).toBe("#FFFFFF");
    expect(lightColors.accent).toBe("#FFC61E");
    expect(lightColors.onAccent).toBe("#1B365D");
  });

  it("uses the light-navy primary with navy text in dark mode", () => {
    expect(darkColors.primary).toBe("#8FB3E8");
    expect(darkColors.primaryPressed).toBe("#A0BEEB");
    expect(darkColors.onPrimary).toBe("#1B365D");
    expect(darkColors.onAccent).toBe("#1B365D");
    expect(darkColors.accent).toBe("#FFC61E");
  });

  it("never pairs the accent with a white label", () => {
    expect(lightColors.onAccent).not.toBe("#FFFFFF");
    expect(darkColors.onAccent).not.toBe("#FFFFFF");
    expect(darkColors.onPrimary).not.toBe("#FFFFFF");
  });
});
