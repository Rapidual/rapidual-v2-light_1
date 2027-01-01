import { render } from "@testing-library/react-native";
import Welcome from "../app/(auth)/welcome";

describe("Welcome screen", () => {
  it("shows the brand pitch and primary CTAs", async () => {
    const view = await render(<Welcome />);
    expect(await view.findByText("Create account")).toBeOnTheScreen();
    expect(view.getByTestId("brand-lockup")).toBeOnTheScreen();
    expect(view.getByText("Rapidual")).toBeOnTheScreen();
    expect(view.getByText(/Laundry and Errands/)).toBeOnTheScreen();
    expect(view.getByText("One Trip.")).toBeOnTheScreen();
    expect(view.getByText("I already have an account")).toBeOnTheScreen();
    expect(view.getByText("Pay after we count")).toBeOnTheScreen();
    expect(view.getByText("$5 to $7 a bag")).toBeOnTheScreen();
    expect(view.getByText(/No subscription/)).toBeOnTheScreen();
    expect(view.queryByText(/94%/)).toBeNull();
  });
});
