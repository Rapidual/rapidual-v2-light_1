export function themeVariables(scheme: "light" | "dark"): Record<`--${string}`, string>;
export function themeExtendColors(): Record<string, string | Record<string, string>>;
