import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { DeleteAccountFlow, type ActiveDeletion } from "@rapidual/ui";

function screen(loadActive: () => Promise<ActiveDeletion | null>, submit = jest.fn(async () => ({ ok: true }))) {
  return render(
    <DeleteAccountFlow
      appearance="light"
      loadActive={loadActive}
      submit={submit}
      clearLocal={jest.fn(async () => undefined)}
      onTrack={jest.fn()}
      onBackToAccount={jest.fn()}
      onDone={jest.fn()}
      onContactSupport={jest.fn()}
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

  it("shows the nothing-deleted error", async () => {
    const submit = jest.fn(async () => ({ ok: false, nothingDeleted: true }));
    const view = await screen(async () => null, submit);
    await act(async () => {
      fireEvent.changeText(await view.findByTestId("delete-account-confirm-input"), "DELETE");
    fireEvent.press(view.getByTestId("delete-account-delete"));
    });
    expect(await view.findByText("We couldn't delete your account")).toBeOnTheScreen();
    expect(view.getByText("Nothing was deleted…")).toBeOnTheScreen();
    expect(view.getByTestId("delete-account-try-again")).toBeOnTheScreen();
    expect(view.getByTestId("delete-account-contact-support")).toBeOnTheScreen();
  });

  it("shows Deleting… and the success screen", async () => {
    let resolveSubmit: (value: { ok: boolean }) => void = () => undefined;
    const submit = jest.fn(() => new Promise<{ ok: boolean }>((resolve) => {
      resolveSubmit = resolve;
    }));
    const view = await screen(async () => null, submit);
    await act(async () => {
      fireEvent.changeText(await view.findByTestId("delete-account-confirm-input"), "DELETE");
    fireEvent.press(view.getByTestId("delete-account-delete"));
    });
    expect(await view.findByText("Deleting…")).toBeOnTheScreen();
    await act(async () => {
      resolveSubmit({ ok: true });
    });
    expect(await view.findByText("Your account is deleted")).toBeOnTheScreen();
    expect(view.getByText("Thanks for trying Rapidual. You can sign up again anytime.")).toBeOnTheScreen();
    await waitFor(() => expect(view.getByTestId("delete-account-done")).toBeOnTheScreen());
  });
});
