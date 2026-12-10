import { act, render } from "@testing-library/react-native";
import { ScheduleWizard } from "../src/components/schedule/ScheduleWizard";

async function tap(node: { props: { onClick?: () => void; onPress?: () => void } }) {
  const press = node.props.onClick ?? node.props.onPress;
  if (!press) throw new Error("missing press handler");
  await act(async () => {
    press();
  });
}

describe("ScheduleWizard", () => {
  it("has no same-day fee on the bag step or the review", async () => {
    const view = await render(<ScheduleWizard />);
    expect(view.queryByText(/rush/i)).toBeNull();
    expect(view.queryByText(/\+\$5/)).toBeNull();

    await tap(view.getByTestId("wizard-continue"));
    await tap(view.getByTestId("schedule-date-open"));
    await tap(view.getByTestId("wizard-continue"));

    expect(view.queryByText(/rush/i)).toBeNull();
    expect(view.queryByText(/\+\$5/)).toBeNull();
    expect(view.getByText("Bags")).toBeOnTheScreen();

    await tap(view.getByTestId("wizard-continue"));
    await tap(view.getByTestId("wizard-continue"));

    expect(view.getByTestId("booking-review")).toBeOnTheScreen();
    expect(view.getByTestId("booking-review-repeat")).toBeOnTheScreen();
    expect(view.getByTestId("booking-review-promo")).toBeOnTheScreen();
    expect(view.getByTestId("booking-review-promo-apply")).toBeOnTheScreen();
    expect(view.getByTestId("booking-review-total")).toBeOnTheScreen();
    expect(view.getByTestId("booking-review-submit")).toBeOnTheScreen();
    expect(view.queryByText(/rush/i)).toBeNull();
  });
});
