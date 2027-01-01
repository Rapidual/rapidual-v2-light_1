/**
 * Customer miles and CO2 come only from measured WashHQ telemetry.
 * Missing telemetry, a placeholder depot, or a disabled switch stays "coming soon".
 */

export type SustainabilitySummary =
  | { status: "coming_soon"; milesSaved: null; co2Kg: null; label: "Coming soon" }
  | { status: "ready"; milesSaved: number; co2Kg: number; label: string };

export interface SustainabilityInput {
  washHqTelemetryPresent: boolean;
  washHqConfirmed: boolean;
  telemetryEnabled: boolean;
  depotPlaceholder: boolean;
  milesSaved: number | null;
  co2Kg: number | null;
}

export function sustainabilitySummary(input: SustainabilityInput): SustainabilitySummary {
  const real =
    input.washHqTelemetryPresent &&
    input.washHqConfirmed &&
    input.telemetryEnabled &&
    !input.depotPlaceholder &&
    typeof input.milesSaved === "number" &&
    Number.isFinite(input.milesSaved) &&
    typeof input.co2Kg === "number" &&
    Number.isFinite(input.co2Kg);
  if (!real) {
    return { status: "coming_soon", milesSaved: null, co2Kg: null, label: "Coming soon" };
  }
  return {
    status: "ready",
    milesSaved: input.milesSaved!,
    co2Kg: input.co2Kg!,
    label: `${input.milesSaved} miles · ${input.co2Kg} kg CO₂`,
  };
}
