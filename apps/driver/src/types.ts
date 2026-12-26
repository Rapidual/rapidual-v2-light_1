import type { BagCustody, RouteStopStatus, StopException, StopKind } from "@rapidual/shared";

export interface DriverStop {
  id: string;
  serviceDate: string;
  seq: number;
  kind: StopKind;
  status: RouteStopStatus;
  assignedDriverId: string | null;
  orderId: string | null;
  customerName: string;
  address: string;
  lat: number | null;
  lng: number | null;
  coordSource: string | null;
  expectedBagCount: number | null;
  parcelCount: number | null;
  notes: string | null;
  proofPhotoPath: string | null;
  exception: StopException | null;
  scannedTags: string[];
  routeId: string | null;
}

export interface DriverBag {
  id: string;
  orderId: string;
  tagId: string;
  custody: BagCustody;
}

export interface DriverWorld {
  stops: DriverStop[];
  bags: DriverBag[];
}

export interface WashHqPoint {
  lat: number;
  lng: number;
  addressLine: string | null;
  placeholder: boolean;
}
