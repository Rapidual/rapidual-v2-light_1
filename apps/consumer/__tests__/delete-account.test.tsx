import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { DeleteAccountFlow, type ActiveDeletion } from "@rapidual/ui";

const mockCall = jest.fn();

function screen(loadActive: () => Promise<ActiveDeletion | null>, submit: () => Promise<{ ok: boolean; appleByHand?: boolean }> = jest.fn(async () => ({ ok: true }))) {
  return render(
    <DeleteAccountFlow
      appearance="light"
      loadActive={loadActive}
      submit={submit}
      clearLocal={jest.fn(async () => undefined)}
      onTrack={jest.fn()}
      onBackToAccount={jest.fn()}
      onDone={jest.fn()}
      onContactSupport={mockCall}
      supportPhone="(714) 321-1421"
    />,
  );
}

describe("Delete account", () => {
  it("shows what is deleted and what is kept", async () => {
    const view = await screen(async () => null);
    expect(await view.findByText("This permanently deletes your Rapidual account. You can't undo it.")).toBeOnTheScreen();
    expect(view.getByText("What we delete")).toBeOnTheScreen();
    expect(view.getByText(/Photos of your bags/)).toBeOnTheScreen();
    expect(view.getByText(/Anonymized order and tax records/)).toBeOnTheScreen();
    expect(view.getByTestId("delete-account-delete")).toBeOnTheScreen();
  });

  it("tries the check again when it didn't load, and doesn't leave a button that does nothing", async () => {
    const load = jest.fn<Promise<ActiveDeletion | null>, []>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(null), submit = jest.fn(async () => ({ ok: true }));
    const view = await screen(load, submit);
    await fireEvent.press(await view.findByTestId("delete-account-try-again"));
    expect(load).toHaveBeenCalledTimes(2);
    expect(submit).not.toHaveBeenCalled();
    expect(await view.findByTestId("delete-account-delete")).toBeOnTheScreen();
    expect(view.queryByTestId("delete-account-error")).toBeNull();
  });

  it("blocks an active order and does not offer deletion", async () => {
    const view = await screen(async () => ({
      bags: 2,
      returnOn: "Friday, May 1",
      orderId: "order-1",
      label: "Laundry order",
    }));
    expect(await view.findByText("We'll finish returning your bags first")).toBeOnTheScreen();
    expect(view.getByText("2 bags are at WashHQ and come back Friday, May 1. You can delete your account after they're delivered.")).toBeOnTheScreen();
    expect(view.getByTestId("delete-account-track")).toBeOnTheScreen();
    expect(view.getByTestId("delete-account-back")).toBeOnTheScreen();
    expect(view.queryByTestId("delete-account-delete")).toBeNull();
  });

  it("does not delete until DELETE is typed", async () => {
    const submit = jest.fn(async () => ({ ok: true }));
    const view = await screen(async () => null, submit);
    await fireEvent.press(await view.findByTestId("delete-account-delete"));
    expect(submit).not.toHaveBeenCalled();
  });

  it.each([[true, 1], [false, 0]])("an Apple account sees the last step only when we couldn't do it (%s)", async (appleByHand, shown) => {
    const view = await screen(async () => null, jest.fn(async () => ({ ok: true, appleByHand })));
    await fireEvent.changeText(await view.findByTestId("delete-account-confirm-input"), "DELETE");
    await fireEvent.press(view.getByTestId("delete-account-delete"));
    expect(await view.findByText("Your account is deleted")).toBeOnTheScreen();
    expect(view.queryAllByText(/Choose Rapidual, then stop using it/)).toHaveLength(shown);
  });

  it("shows the nothing-deleted error", async () => {
    const submit = jest.fn(async () => ({ ok: false, nothingDeleted: true }));
    const view = await screen(async () => null, submit);
    await fireEvent.changeText(await view.findByTestId("delete-account-confirm-input"), "DELETE");
    await fireEvent.press(view.getByTestId("delete-account-delete"));
    expect(await view.findByText("We couldn't delete your account")).toBeOnTheScreen();
    expect(view.getByText("Nothing was deleted…")).toBeOnTheScreen();
    expect(view.getByTestId("delete-account-try-again")).toBeOnTheScreen();
    expect(view.getByText("Call support (714) 321-1421")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("delete-account-contact-support"));
    expect(mockCall).toHaveBeenCalledTimes(1);
  });

  it("shows the processing message when a payment is still open", async () => {
    const submit = jest.fn(async () => ({ ok: false, code: "payment_open", nothingDeleted: true }));
    const view = await screen(async () => null, submit);
    await fireEvent.changeText(await view.findByTestId("delete-account-confirm-input"), "DELETE");
    await fireEvent.press(view.getByTestId("delete-account-delete"));
    expect(await view.findByText("A payment is still processing. Try again in a few minutes.")).toBeOnTheScreen();
    expect(view.queryByText("Nothing was deleted…")).toBeNull();
    expect(view.queryByText("We'll finish returning your bags first")).toBeNull();
  });

  it("shows Checking… when the response is lost", async () => {
    const submit = jest.fn(async () => {
      throw new Error("network");
    });
    const view = await screen(async () => null, submit);
    await fireEvent.changeText(await view.findByTestId("delete-account-confirm-input"), "DELETE");
    await fireEvent.press(view.getByTestId("delete-account-delete"));
    expect(await view.findByTestId("delete-account-checking")).toBeOnTheScreen();
    expect(view.getByText("Checking…")).toBeOnTheScreen();
    expect(view.queryByText("Nothing was deleted…")).toBeNull();
  });

  it("shows Deleting… and the success screen", async () => {
    let resolveSubmit: (value: { ok: boolean }) => void = () => undefined;
    const submit = jest.fn(() => new Promise<{ ok: boolean }>((resolve) => {
      resolveSubmit = resolve;
    }));
    const view = await screen(async () => null, submit);
    await fireEvent.changeText(await view.findByTestId("delete-account-confirm-input"), "DELETE");
    await fireEvent.press(view.getByTestId("delete-account-delete"));
    expect(await view.findByText("Deleting…")).toBeOnTheScreen();
    await act(async () => {
      resolveSubmit({ ok: true });
    });
    expect(await view.findByText("Your account is deleted")).toBeOnTheScreen();
    expect(view.getByText("Thanks for trying Rapidual. You can sign up again anytime.")).toBeOnTheScreen();
    await waitFor(() => expect(view.getByTestId("delete-account-done")).toBeOnTheScreen());
  });
});
