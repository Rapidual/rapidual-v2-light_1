import { OC_SERVICE_AREA_BBOX, type ServiceAreaBBox } from "@rapidual/logistics-engine";

/**
 * The one service-area value the driver hands to the optimizer and reads
 * back for map pins. There is not a second copy of the Orange County box.
 */
export function driverServiceArea(): ServiceAreaBBox {
  return OC_SERVICE_AREA_BBOX;
}
