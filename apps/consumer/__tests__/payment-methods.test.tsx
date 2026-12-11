import { fireEvent, render, waitFor } from "@testing-library/react-native";
import PaymentMethods from "../app/payment-methods";
import { detachCard, listSavedCards, setDefaultCard } from "@/lib/payments";
import { useWallet } from "@/store/wallet";
import { SAMPLE_CARDS } from "../test-fixtures/sample-cards";

jest.mock("@/lib/payments", () => ({
  listSavedCards: jest.fn(),
  presentAddCard: jest.fn(),
  detachCard: jest.fn(),
  setDefaultCard: jest.fn(),
}));

const listSavedCardsMock = jest.mocked(listSavedCards);
const setDefaultCardMock = jest.mocked(setDefaultCard);
const detachCardMock = jest.mocked(detachCard);

const visa = { id: "pm_visa", brand: "Visa", last4: "1881", exp: "08/28", isDefault: true };
const other = { id: "pm_mc", brand: "Mastercard", last4: "0005", exp: "11/28", isDefault: false };

function expectNoSampleCards(view: { queryByText: (text: RegExp) => unknown }) {
  expect(view.queryByText(/4242/)).toBeNull();
  expect(view.queryByText(/5566/)).toBeNull();
  expect(view.queryByText(/Sample cards/)).toBeNull();
}

describe("payment methods screen", () => {
  beforeEach(() => {
    useWallet.setState({ cards: [], status: "idle", busy: false, pendingId: null });
    listSavedCardsMock.mockReset();
    setDefaultCardMock.mockReset();
    detachCardMock.mockReset();
  });

  it("shows a loading state and no sample cards while the list is in flight", async () => {
    useWallet.setState({ status: "loading", cards: SAMPLE_CARDS });
    const view = await render(<PaymentMethods />);
    expect(view.getByText("Loading your cards")).toBeOnTheScreen();
    expect(view.getByLabelText("Loading your cards")).toBeOnTheScreen();
    expect(view.queryByText("Add payment method")).toBeNull();
    expectNoSampleCards(view);
  });

  it("shows an error and Retry, and never the sample cards", async () => {
    useWallet.setState({ status: "error", cards: SAMPLE_CARDS });
    const view = await render(<PaymentMethods />);
    expect(view.getByText("Couldn't load your cards")).toBeOnTheScreen();
    expect(view.getByLabelText("Retry")).toBeOnTheScreen();
    expect(view.queryByText("Add payment method")).toBeNull();
    expect(view.queryByLabelText(/Make /)).toBeNull();
    expect(view.queryByLabelText(/Remove /)).toBeNull();
    expectNoSampleCards(view);
  });

  it("retries a failed list into the empty state", async () => {
    useWallet.setState({ status: "error", cards: [] });
    listSavedCardsMock.mockResolvedValue({ ok: true, cards: [] });
    const view = await render(<PaymentMethods />);
    fireEvent.press(view.getByLabelText("Retry"));
    expect(await view.findByText("No saved cards yet.")).toBeOnTheScreen();
    expect(view.getByText("Add payment method")).toBeOnTheScreen();
    expectNoSampleCards(view);
    expect(listSavedCardsMock).toHaveBeenCalledTimes(1);
  });

  it("shows the add action and no card rows when the customer has no cards", async () => {
    useWallet.setState({ status: "loaded", cards: [] });
    const view = await render(<PaymentMethods />);
    expect(view.getByTestId("payment-methods-empty")).toBeOnTheScreen();
    expect(view.getByText("No saved cards yet.")).toBeOnTheScreen();
    expect(view.getByText("Add payment method")).toBeOnTheScreen();
    expect(view.queryByText("Couldn't load your cards")).toBeNull();
    expectNoSampleCards(view);
  });

  it("renders loaded cards and sends Make default to Stripe", async () => {
    useWallet.setState({ status: "loaded", cards: [visa, other] });
    setDefaultCardMock.mockResolvedValue(true);
    listSavedCardsMock.mockResolvedValue({
      ok: true,
      cards: [{ ...visa, isDefault: false }, { ...other, isDefault: true }],
    });
    const view = await render(<PaymentMethods />);
    expect(view.getByText("Visa •••• 1881")).toBeOnTheScreen();
    expect(view.getByText("Mastercard •••• 0005")).toBeOnTheScreen();
    expect(view.queryByLabelText("Remove Visa card ending in 1881")).toBeNull();
    expect(view.getByLabelText("Make Mastercard card ending in 0005 the default")).toBeOnTheScreen();
    expect(view.getByLabelText("Remove Mastercard card ending in 0005")).toBeOnTheScreen();
    expectNoSampleCards(view);

    fireEvent.press(view.getByLabelText("Make Mastercard card ending in 0005 the default"));
    await waitFor(() => expect(setDefaultCardMock).toHaveBeenCalledWith("pm_mc"));
    await waitFor(() => {
      expect(useWallet.getState().cards.find((card) => card.id === other.id)?.isDefault).toBe(true);
    });
    expectNoSampleCards(view);
  });

  it("leaves the card in place when Stripe refuses the change", async () => {
    useWallet.setState({ status: "loaded", cards: [visa, other] });
    setDefaultCardMock.mockResolvedValue(false);
    const view = await render(<PaymentMethods />);
    fireEvent.press(view.getByLabelText("Make Mastercard card ending in 0005 the default"));
    expect(await view.findByText("Couldn't make that card the default. Try again.")).toBeOnTheScreen();
    expect(view.getByText("Mastercard •••• 0005")).toBeOnTheScreen();
    expect(setDefaultCardMock).toHaveBeenCalledWith("pm_mc");
    expect(listSavedCardsMock).not.toHaveBeenCalled();
    expectNoSampleCards(view);
  });

  it("sends Remove to Stripe for a real card", async () => {
    useWallet.setState({ status: "loaded", cards: [visa, other] });
    detachCardMock.mockResolvedValue(true);
    listSavedCardsMock.mockResolvedValue({ ok: true, cards: [visa] });
    const view = await render(<PaymentMethods />);
    fireEvent.press(view.getByLabelText("Remove Mastercard card ending in 0005"));
    await waitFor(() => expect(detachCardMock).toHaveBeenCalledWith("pm_mc"));
    await waitFor(() => expect(view.queryByText("Mastercard •••• 0005")).toBeNull());
    expect(view.getByText("Visa •••• 1881")).toBeOnTheScreen();
    expectNoSampleCards(view);
  });
});
