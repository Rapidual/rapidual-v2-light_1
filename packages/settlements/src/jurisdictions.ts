import { PILOT_ZIPS, SERVICE_AREA_ZIPS, serviceAreaCity, type ServiceAreaCity } from "@rapidual/shared";

/**
 * Combined California sales-tax rates for the Rapidual pilot cities.
 * CDTFA city tables effective October 1, 2026: 7.25% statewide + 0.50% Orange
 * County Local Transportation Authority. None of these cities adds its own
 * district tax. Rates are stored as hundredths of a percent (775 = 7.75%).
 *
 * Checkout still refuses a ZIP whose rate an accountant has not set on
 * `app_settings.shop.tax_bps`. These defaults are for liability reporting
 * when an order already stored its charged tax.
 */
export const OC_COMBINED_TAX_BPS = 775;
export const CA_STATE_BASE_BPS = 725;
export const OC_LTA_BPS = 50;

export interface JurisdictionRate {
  zip: string;
  city: ServiceAreaCity;
  jurisdiction: string;
  taxBps: number;
  source: string;
}

const SOURCE = "CDTFA city rates effective 2026-10-01";

export const PILOT_JURISDICTIONS: readonly JurisdictionRate[] = Object.freeze(
  PILOT_ZIPS.map((zip) => {
    const city = serviceAreaCity(zip);
    if (!city) throw new Error(`pilot ZIP ${zip} has no city`);
    return {
      zip,
      city,
      jurisdiction: `${city}, Orange County, CA`,
      taxBps: OC_COMBINED_TAX_BPS,
      source: SOURCE,
    };
  }),
);

const BY_ZIP = new Map(PILOT_JURISDICTIONS.map((row) => [row.zip, row]));

export function jurisdictionForZip(zip: string): JurisdictionRate | null {
  return BY_ZIP.get(zip) ?? null;
}

export function taxBpsForZip(zip: string, overrideBps?: number | null): number | null {
  if (overrideBps != null) return overrideBps;
  return jurisdictionForZip(zip)?.taxBps ?? null;
}

export function pilotCities(): readonly ServiceAreaCity[] {
  return Object.keys(SERVICE_AREA_ZIPS) as ServiceAreaCity[];
}
