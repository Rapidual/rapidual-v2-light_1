import { useState } from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { AddressSearch } from "../src/components/address/AddressSearch";
import { PinConfirm } from "../src/components/address/PinConfirm";
import { supabase } from "@/lib/supabase";
import { nudgePin, type GeocodeCandidate } from "@rapidual/utils";

const outside: GeocodeCandidate = {
  lat: 33.75,
  lng: -117.87,
  zip: "92701",
  line1: "1 Out St",
  city: "Santa Ana",
  state: "CA",
  fullAddress: "1 Out St, Santa Ana, CA 92701",
  mapboxId: "out",
};

describe("address gate", () => {
  it("shows a danger error and retry when search fails, and does not book", async () => {
    const geocode = jest.fn().mockResolvedValue({ ok: false, reason: "unavailable" });
    const onSelect = jest.fn();
    const view = await render(<AddressSearch geocode={geocode} onSelect={onSelect} onBack={jest.fn()} />);
    fireEvent.changeText(view.getByLabelText("Street address"), "123 Main St");
    await waitFor(() => expect(view.getByText("Can't search right now")).toBeOnTheScreen());
    expect(StyleSheet.flatten(view.getByText("Can't search right now").props.style).color).toBe("#B3261E");
    fireEvent.press(view.getByLabelText("Try again"));
    await waitFor(() => expect(geocode.mock.calls.length).toBeGreaterThan(1));
    expect(onSelect).not.toHaveBeenCalled();
    const orders = (supabase.from as jest.Mock).mock.calls.filter((call) => call[0] === "orders");
    expect(orders).toHaveLength(0);
  });

  it("lets the customer pick a pilot street and does not book from search", async () => {
    const onSelect = jest.fn();
    const geocode = jest.fn().mockResolvedValue({
      ok: true,
      lat: 33.6846,
      lng: -117.8265,
      zip: "92618",
      line1: "1 Pilot St",
      city: "Irvine",
      state: "CA",
      fullAddress: "1 Pilot St, Irvine, CA 92618",
      mapboxId: "pilot",
    });
    const view = await render(<AddressSearch geocode={geocode} onSelect={onSelect} onBack={jest.fn()} />);
    fireEvent.changeText(view.getByTestId("address-street"), "1 Pilot St");
    const row = await view.findByTestId("address-suggestion-0");
    fireEvent.press(row);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect((supabase.from as jest.Mock).mock.calls.some((call) => call[0] === "orders")).toBe(false);
  });

  it("nudges the pin and confirms with Use this location, then offers the waitlist outside the pilot", async () => {
    const onOut = jest.fn();
    const onSave = jest.fn();
    const view = await render(
      <PinConfirm
        address={outside}
        pin={{ lat: outside.lat, lng: outside.lng }}
        label="Home"
        unit=""
        onPin={jest.fn()}
        onLabel={jest.fn()}
        onUnit={jest.fn()}
        onBack={jest.fn()}
        onSave={onSave}
        onOutOfArea={onOut}
        check={async () => ({ ok: true, inServiceArea: false, zip: "92701", city: null, reason: "out_of_area" })}
      />,
    );
    expect(view.getByLabelText("Move pin up 10 meters")).toBeOnTheScreen();
    expect(view.getByLabelText("Move pin down 10 meters")).toBeOnTheScreen();
    expect(view.getByLabelText("Move pin left 10 meters")).toBeOnTheScreen();
    expect(view.getByLabelText("Move pin right 10 meters")).toBeOnTheScreen();
    fireEvent.press(view.getByLabelText("Use this location"));
    await waitFor(() => expect(view.getByTestId("pin-waitlist")).toBeOnTheScreen());
    expect(view.queryByTestId("address-save")).toBeNull();
    fireEvent.press(view.getByLabelText("Join the waitlist"));
    expect(onOut).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves the coordinates after a 10 meter nudge", async () => {
    const saved: { lat: number; lng: number }[] = [];
    const start = { lat: outside.lat, lng: outside.lng };
    function Harness() {
      const [pin, setPin] = useState(start);
      return (
        <PinConfirm
          address={outside}
          pin={pin}
          label="Home"
          unit=""
          onPin={setPin}
          onLabel={() => {}}
          onUnit={() => {}}
          onBack={() => {}}
          onOutOfArea={() => {}}
          check={async () => ({ ok: true, inServiceArea: true, zip: "92618", city: "Irvine", reason: "in_area" })}
          onSave={() => {
            saved.push(pin);
            return null;
          }}
        />
      );
    }
    const view = await render(<Harness />);
    fireEvent.press(view.getByLabelText("Move pin up 10 meters"));
    fireEvent.press(view.getByLabelText("Use this location"));
    await waitFor(() => expect(view.getByTestId("address-save")).toBeOnTheScreen());
    fireEvent.press(view.getByTestId("address-save"));
    const nudged = nudgePin(start, "north", 10);
    expect(saved[0]?.lat).toBeCloseTo(nudged.lat, 5);
    expect(saved[0]?.lng).toBeCloseTo(nudged.lng, 5);
    expect(saved[0]?.lat).not.toBe(start.lat);
  });
});
