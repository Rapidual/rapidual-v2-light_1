import { fireEvent, render } from "@testing-library/react-native";
import { AppErrorBoundary, ErrorFallbackScreen } from "@rapidual/ui";

const BODY = "An unexpected error stopped this screen. Try again. If it keeps happening, close the app and open it again.";

describe("ErrorFallbackScreen", () => {
  it("exposes a labeled fallback and retry", async () => {
    const onRetry = jest.fn();
    const view = await render(<ErrorFallbackScreen onRetry={onRetry} />);
    expect(view.getByTestId("error-fallback")).toBeOnTheScreen();
    expect(view.getByLabelText("Something went wrong")).toBeOnTheScreen();
    expect(view.getByLabelText(BODY)).toBeOnTheScreen();
    fireEvent.press(view.getByTestId("error-fallback-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(view.getByLabelText("Try again")).toBeOnTheScreen();
  });
});

describe("AppErrorBoundary", () => {
  it("shows the fallback instead of the raw error", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const onError = jest.fn();
    function Boom(): never {
      throw new Error("ada@rapidual.app token=secret");
    }
    const view = await render(
      <AppErrorBoundary onError={onError}>
        <Boom />
      </AppErrorBoundary>,
    );
    expect(view.getByTestId("error-fallback")).toBeOnTheScreen();
    expect(view.getByLabelText("Something went wrong")).toBeOnTheScreen();
    expect(view.queryByText(/ada@rapidual.app/)).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
