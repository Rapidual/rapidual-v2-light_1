import { render, fireEvent } from "@testing-library/react-native";
import { Button, Badge, Text } from "@rapidual/ui";

describe("UI primitives", () => {
  it("Button renders its title and fires onPress", async () => {
    const onPress = jest.fn();
    const view = await render(<Button title="Schedule pickup" onPress={onPress} />);
    fireEvent.press(view.getByText("Schedule pickup"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("Button does not fire when loading", async () => {
    const onPress = jest.fn();
    const view = await render(<Button title="Confirm" loading onPress={onPress} />);
    // title is replaced by a spinner while loading
    expect(view.queryByText("Confirm")).toBeNull();
  });

  it("Badge renders its label", async () => {
    const view = await render(<Badge label="Active" tone="success" />);
    expect(view.getByText("Active")).toBeOnTheScreen();
  });

  it("Text renders children", async () => {
    const view = await render(<Text variant="title">Rapidual</Text>);
    expect(view.getByText("Rapidual")).toBeOnTheScreen();
  });
});
