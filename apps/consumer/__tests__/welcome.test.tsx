import { render } from "@testing-library/react-native";
import Welcome from "../app/(auth)/welcome";

describe("Welcome screen", () => {
  it("shows the brand pitch and primary CTAs", async () => {
    const view = await render(<Welcome />);
    expect(await view.findByText("Create account")).toBeOnTheScreen();
    expect(view.getByText("I already have an account")).toBeOnTheScreen();
    expect(view.getAllByText(/94%\+/).length).toBeGreaterThan(0);
  });
});
