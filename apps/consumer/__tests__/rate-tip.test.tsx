import { act, render } from "@testing-library/react-native";
import RateOrder from "../app/rate/[id]";

async function tap(node: { props: { onClick?: () => void; onPress?: () => void } }) {
  const press = node.props.onClick ?? node.props.onPress;
  if (!press) throw new Error("missing press handler");
  await act(async () => {
    press();
  });
}

const mockPresentTipPayment = jest.fn();
const mockSubmitRating = jest.fn(async (
  _orderId: string,
  _rating: { driver: number; timeliness: number; quality: number; tipCents: number; comments: string },
) => true);

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({ id: "ord_1" }),
  Link: ({ children }: { children?: unknown }) => children,
  Stack: Object.assign(() => null, { Screen: () => null }),
  Tabs: Object.assign(() => null, { Screen: () => null }),
}));

jest.mock("@/lib/payments", () => ({
  presentTipPayment: (...args: unknown[]) => mockPresentTipPayment(...args),
}));

jest.mock("@/data/repo", () => {
  const actual = jest.requireActual("@/data/repo");
  return {
    ...actual,
    submitRating: (
      orderId: string,
      rating: { driver: number; timeliness: number; quality: number; tipCents: number; comments: string },
    ) => mockSubmitRating(orderId, rating),
  };
});

describe("rate and tip", () => {
  beforeEach(() => {
    mockPresentTipPayment.mockReset();
    mockSubmitRating.mockClear();
    mockSubmitRating.mockResolvedValue(true);
  });

  it("charges the selected preset once, in cents", async () => {
    mockPresentTipPayment.mockResolvedValue({ ok: true, message: "Tip sent", amountCents: 500 });
    const view = await render(<RateOrder />);
    await tap(view.getByTestId("rating-driver-star-5"));
    await tap(view.getByTestId("tip-option-5"));
    await tap(view.getByTestId("rating-submit"));
    expect(mockPresentTipPayment).toHaveBeenCalledTimes(1);
    expect(mockPresentTipPayment).toHaveBeenCalledWith("ord_1", 500);
    expect(await view.findByTestId("rating-success")).toBeOnTheScreen();
  });

  it("does not charge when no tip is selected", async () => {
    const view = await render(<RateOrder />);
    await tap(view.getByTestId("rating-experience-star-4"));
    await tap(view.getByTestId("tip-option-none"));
    await tap(view.getByTestId("rating-submit"));
    expect(mockPresentTipPayment).not.toHaveBeenCalled();
    expect(mockSubmitRating).toHaveBeenCalledWith("ord_1", expect.objectContaining({ tipCents: 0 }));
    expect(await view.findByTestId("rating-success")).toBeOnTheScreen();
  });

  it("ignores a second press while the tip is in flight", async () => {
    let resolvePay: (value: { ok: boolean; message: string; amountCents: number }) => void = () => undefined;
    mockPresentTipPayment.mockImplementation(
      () => new Promise((resolve) => {
        resolvePay = resolve;
      }),
    );
    const view = await render(<RateOrder />);
    await tap(view.getByTestId("rating-driver-star-5"));
    await tap(view.getByTestId("tip-option-3"));
    const submit = view.getByTestId("rating-submit");
    await tap(submit);
    await tap(view.getByTestId("rating-submit"));
    expect(mockPresentTipPayment).toHaveBeenCalledTimes(1);
    expect(mockPresentTipPayment).toHaveBeenCalledWith("ord_1", 300);
    resolvePay({ ok: true, message: "Tip sent", amountCents: 300 });
    expect(await view.findByTestId("rating-success")).toBeOnTheScreen();
  });

  it("shows a decline without saving the rating", async () => {
    mockPresentTipPayment.mockResolvedValue({
      ok: false,
      code: "declined",
      message: "Your card was declined. The tip was not charged.",
    });
    const view = await render(<RateOrder />);
    await tap(view.getByTestId("rating-driver-star-5"));
    await tap(view.getByTestId("tip-option-8"));
    await tap(view.getByTestId("rating-submit"));
    expect(await view.findByTestId("tip-result-declined")).toBeOnTheScreen();
    expect(view.getByText("Card declined")).toBeOnTheScreen();
    expect(view.queryByTestId("rating-success")).toBeNull();
    expect(mockSubmitRating).not.toHaveBeenCalled();
  });
});
