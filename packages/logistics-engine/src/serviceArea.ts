/**
 * Inclusive lat/lng envelope of Orange County, California.
 *
 * Source: U.S. Census Bureau TIGER/Line 2026 county shapefile
 * tl_2026_us_county.zip, GEOID 06059 (STATEFP 06, COUNTYFP 059),
 * https://www2.census.gov/geo/tiger/TIGER2026/COUNTY/tl_2026_us_county.zip
 * Dataset year 2026 (shapefile dated 2026-10-01). Retrieved 2026-12-11.
 * The four edges are the NAD83 vertex min/max (GCS_North_American_1983).
 * The TIGERweb State_County Counties layer, January 1, 2026 vintage,
 * returns the same edges to 6 decimal degrees:
 * https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1
 *
 * The county polygon includes offshore water. TIGER/Line 2026 Technical
 * Documentation says legal county subdivisions do not extend across
 * territorial sea to cover the whole county, and this record's AWATER is
 * 405,284,100 m². The westernmost vertex is longitude -118.147806 at
 * latitude 33.694083, seaward of the coast. The box keeps that water.
 * No buffer is applied: widening the official envelope would accept more
 * of Los Angeles, Riverside, San Bernardino, and San Diego with no measured
 * need. The check is the rectangle, so ocean and neighboring-county land
 * inside these edges also pass. NAD83 degrees are compared directly with
 * WGS84 GPS; they differ by about a meter here, and this gate does not
 * shift the edges for that.
 */
export interface ServiceAreaBBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export const OC_SERVICE_AREA_BBOX: ServiceAreaBBox = {
  minLat: 33.333992,
  maxLat: 33.947636,
  minLng: -118.147806,
  maxLng: -117.412987,
};

/** Inclusive. The boundary itself is inside the service area. */
export function isInsideServiceArea(
  lat: number,
  lng: number,
  area: ServiceAreaBBox = OC_SERVICE_AREA_BBOX,
): boolean {
  return lat >= area.minLat && lat <= area.maxLat && lng >= area.minLng && lng <= area.maxLng;
}
