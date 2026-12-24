import { fireEvent, render } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";

const mockBlock = jest.fn(async (_id: string, _r: string | null): Promise<string | null> => null);
jest.mock("@/partner/admin", () => ({ blockProduct: (id: string, r: string | null) => mockBlock(id, r) }));

import { NO_ROLES } from "@/lib/modes";
import { TakeDown } from "@/partner/TakeDown";
import { useRoles } from "@/store/roles";

const show = (admin: boolean) => {
  useRoles.setState({ userId: "u1", roles: { ...NO_ROLES, admin } });
  return render(<ThemeProvider scheme="light"><TakeDown productId="x1" storeName="Paper & Bow" /></ThemeProvider>);
};

it("isn't there for a shopper", async () => {
  expect((await show(false)).queryByTestId("takedown")).toBeNull();
});

it("takes a reason, says when it didn't save, and can be undone", async () => {
  const view = await show(true);
  await fireEvent.press(view.getByTestId("takedown"));
  await fireEvent.press(view.getByTestId("takedown-send"));
  expect(view.getByText("Say why in a few words")).toBeOnTheScreen();
  expect(mockBlock).not.toHaveBeenCalled();
  await fireEvent.changeText(view.getByTestId("takedown-reason"), "The photo isn't of this item");
  mockBlock.mockResolvedValueOnce("That didn't save. Try again.");
  await fireEvent.press(view.getByTestId("takedown-send"));
  expect(await view.findByText("That didn't save. Try again.")).toBeOnTheScreen();
  await fireEvent.press(view.getByTestId("takedown-send"));
  expect(await view.findByText("It's down")).toBeOnTheScreen();
  await fireEvent.press(view.getByTestId("takedown-undo"));
  expect(mockBlock).toHaveBeenLastCalledWith("x1", null);
  expect(await view.findByTestId("takedown")).toBeOnTheScreen();
});
