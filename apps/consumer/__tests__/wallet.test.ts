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

const initial = {
  cards: useWallet.getState().cards.map((card) => ({ ...card })),
  status: useWallet.getState().status,
};

describe("wallet store", () => {
  beforeEach(() => {
    useWallet.setState({ cards: [], status: "idle", busy: false, pendingId: null });
    listSavedCardsMock.mockReset();
    setDefaultCardMock.mockReset();
    detachCardMock.mockReset();
  });

  it("starts empty, before any list call", () => {
    expect(initial.status).toBe("idle");
    expect(initial.cards).toEqual([]);
    expect(initial.cards).not.toEqual(SAMPLE_CARDS);
    expect(JSON.stringify(initial.cards)).not.toContain("4242");
    expect(JSON.stringify(initial.cards)).not.toContain("5566");
  });

  it("records an error and keeps no cards when the list fails", async () => {
    listSavedCardsMock.mockResolvedValue({ ok: false });
    await useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("error");
    expect(useWallet.getState().cards).toEqual([]);
  });

  it("records an empty list as loaded", async () => {
    listSavedCardsMock.mockResolvedValue({ ok: true, cards: [] });
    await useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("loaded");
    expect(useWallet.getState().cards).toEqual([]);
  });

  it("stores only the cards the server returned", async () => {
    listSavedCardsMock.mockResolvedValue({ ok: true, cards: [visa, other] });
    await useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("loaded");
    expect(useWallet.getState().cards).toEqual([visa, other]);
    expect(useWallet.getState().cards.map((card) => card.last4)).not.toEqual(["4242", "5566"]);
  });

  it("is loading with no cards until the list returns", async () => {
    let finish: (result: Awaited<ReturnType<typeof listSavedCards>>) => void = () => undefined;
    listSavedCardsMock.mockReturnValue(new Promise((resolve) => {
      finish = resolve;
    }));
    const pending = useWallet.getState().hydrate();
    expect(useWallet.getState().status).toBe("loading");
    expect(useWallet.getState().cards).toEqual([]);
    finish({ ok: true, cards: [] });
    await pending;
    expect(useWallet.getState().status).toBe("loaded");
  });

  it("does not change sample rows locally or call Stripe when the list is not loaded", async () => {
    useWallet.setState({ status: "error", cards: SAMPLE_CARDS });
    expect(await useWallet.getState().makeDefault("c1")).toBe("unavailable");
    expect(await useWallet.getState().remove("c2")).toBe("unavailable");
    expect(setDefaultCardMock).not.toHaveBeenCalled();
    expect(detachCardMock).not.toHaveBeenCalled();
    expect(useWallet.getState().cards).toEqual(SAMPLE_CARDS);
  });

  it("calls setDefaultCard and does not mark the card locally when the server refuses", async () => {
    useWallet.setState({ status: "loaded", cards: [visa, other] });
    setDefaultCardMock.mockResolvedValue(false);
    expect(await useWallet.getState().makeDefault(other.id)).toBe("failed");
    expect(setDefaultCardMock).toHaveBeenCalledWith(other.id);
    expect(listSavedCardsMock).not.toHaveBeenCalled();
    expect(useWallet.getState().cards).toEqual([visa, other]);
  });

  it("calls setDefaultCard and reloads the server list on success", async () => {
    useWallet.setState({ status: "loaded", cards: [visa, other] });
    setDefaultCardMock.mockResolvedValue(true);
    const reloaded = [{ ...visa, isDefault: false }, { ...other, isDefault: true }];
    listSavedCardsMock.mockResolvedValue({ ok: true, cards: reloaded });
    expect(await useWallet.getState().makeDefault(other.id)).toBe("updated");
    expect(setDefaultCardMock).toHaveBeenCalledWith(other.id);
    expect(useWallet.getState().cards).toEqual(reloaded);
  });

  it("does not call Stripe when the card is already the default", async () => {
    useWallet.setState({ status: "loaded", cards: [visa, other] });
    expect(await useWallet.getState().makeDefault(visa.id)).toBe("updated");
    expect(setDefaultCardMock).not.toHaveBeenCalled();
  });

  it("calls detachCard and drops the card only after the server confirms", async () => {
    useWallet.setState({ status: "loaded", cards: [visa, other] });
    detachCardMock.mockResolvedValue(false);
    expect(await useWallet.getState().remove(other.id)).toBe("failed");
    expect(detachCardMock).toHaveBeenCalledWith(other.id);
    expect(useWallet.getState().cards).toEqual([visa, other]);

    detachCardMock.mockResolvedValue(true);
    listSavedCardsMock.mockResolvedValue({ ok: true, cards: [visa] });
    expect(await useWallet.getState().remove(other.id)).toBe("updated");
    expect(useWallet.getState().cards).toEqual([visa]);
  });

  it("does not keep a local edit when the reload fails", async () => {
    useWallet.setState({ status: "loaded", cards: [visa, other] });
    detachCardMock.mockResolvedValue(true);
    listSavedCardsMock.mockResolvedValue({ ok: false });
    expect(await useWallet.getState().remove(other.id)).toBe("failed");
    expect(useWallet.getState().status).toBe("error");
    expect(useWallet.getState().cards).toEqual([]);
  });
});
