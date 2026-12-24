import type { Address } from "@rapidual/shared";
import {
  addressInArea,
  canBookAddress,
  futureServiceDates,
  isSavedAddressId,
  matchingSlot,
  nextBagLine,
  PICKUP_WINDOWS,
  priceView,
  closedDatesLine,
  returnLabel,
  returnNote,
} from "../src/components/booking/model";
import { pinNow } from "../test/pinNow";

pinNow("2026-12-23T18:00:00Z");

const irvine: Address = {
  id: "addr_home",
  label: "Home",
  line1: "100 Fixture Ave",
  city: "Irvine",
  state: "CA",
  zip: "92618",
  lat: 33.68,
  lng: -117.8,
  routeId: "oc-irvine-north",
  verifiedSource: "mapbox_search",
};

describe("booking price and return date", () => {
  it("prices 3 bags at $6 from the server ladder and shows the 4th-bag step", () => {
    const price = priceView(3);
    expect(price.tierCents).toBe(600);
    expect(price.amountCents).toBe(1800);
    expect(price.tiers.find((t) => t.current)?.label).toBe("3");
    expect(nextBagLine(3)).toContain("$5.50");
    expect(nextBagLine(3)).toContain("$22.00");
  });

  it("brings laundry back the next driving day, so Friday comes back Monday", () => {
    const day = (serviceDate: string) => ({ serviceDate, returnDate: null, returnClosed: null });
    expect(returnLabel(day("2026-12-10"))).toBe("Back Fri, Dec 11");
    expect(returnLabel(day("2026-12-11"))).toBe("Back Mon, Dec 14");
    expect(returnNote(day("2026-12-10"))).toBeNull();
    expect(returnNote(day("2026-12-11"))).toMatch(/Friday pickups come back Monday/);
  });

  it("uses the server's return date, and names the closed day it waits for", () => {
    const eve = { serviceDate: "2026-12-24", returnDate: "2026-12-28", returnClosed: "Christmas Day" };
    expect(returnLabel(eve)).toBe("Back Mon, Dec 28");
    expect(returnNote(eve)).toBe("We're closed Christmas Day. This pickup comes back Mon, Dec 28.");
  });

  it("lists only closed days inside the days on offer", () => {
    const closed = [{ date: "2026-12-25", name: "Christmas Day" }, { date: "2027-01-01", name: "New Year's Day" }, { date: "2027-07-05", name: "Independence Day" }];
    expect(closedDatesLine(closed, "2027-01-26", "2026-12-23")).toBe("Closed Christmas Day (Fri, Dec 25) and New Year's Day (Fri, Jan 1).");
    expect(closedDatesLine(closed, "2027-01-26", "2027-01-02")).toBeNull();
    expect(closedDatesLine([], "2027-01-26", "2026-12-23")).toBeNull();
    expect(closedDatesLine(closed, null, "2026-12-23")).toBeNull();
  });

  it("offers windows from 8 AM to 6 PM with no gap", () => {
    expect(PICKUP_WINDOWS[0].startHour).toBe(8);
    expect(PICKUP_WINDOWS[PICKUP_WINDOWS.length - 1]?.endHour).toBe(18);
    PICKUP_WINDOWS.slice(1).forEach((w, i) => expect(w.startHour).toBe(PICKUP_WINDOWS[i]?.endHour));
  });

  it("keeps only a future server window on a saved address", () => {
    const today = "2026-12-10";
    expect(futureServiceDates(["2026-12-10", "2026-12-09", "2026-12-15"], today)).toEqual(["2026-12-15"]);
    expect(isSavedAddressId("a1111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isSavedAddressId("pending_local")).toBe(false);
    const slot = {
      serviceDate: "2026-12-15",
      windowLabel: "8–11 AM",
      startsAt: "2026-12-15T16:00:00.000Z",
    };
    expect(matchingSlot([slot], "2026-12-15", "8–11 AM", today)?.startsAt).toBe(slot.startsAt);
    expect(matchingSlot([slot], "2026-12-15", "5–8 PM", today)).toBeNull();
    expect(matchingSlot([slot], "2026-12-09", "8–11 AM", today)).toBeNull();
  });

  it("books only a verified pin in a pilot ZIP", () => {
    expect(canBookAddress(irvine)).toBe(true);
    expect(canBookAddress({ ...irvine, verifiedSource: undefined })).toBe(false);
    expect(addressInArea({ ...irvine, zip: "92701", verifiedSource: undefined })).toBe(false);
    expect(canBookAddress({ ...irvine, zip: "92701" })).toBe(false);
    expect(canBookAddress({ ...irvine, zip: "92660" })).toBe(true);
    expect(canBookAddress({ ...irvine, zip: "92626" })).toBe(true);
    expect(canBookAddress({ ...irvine, zip: "92648" })).toBe(true);
  });
});
