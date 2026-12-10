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
    expect(view.getByTestId("error-fallback-retry")).toHaveStyle({ backgroundColor: "#1B365D" });
    expect(view.getByText("Try again")).toHaveStyle({ color: "#FFFFFF" });
  });

  it("uses the light-blue driver button with navy text", async () => {
    const view = await render(<ErrorFallbackScreen tone="dark" onRetry={jest.fn()} />);
    expect(view.getByTestId("error-fallback-retry")).toHaveStyle({ backgroundColor: "#8FB3E8" });
    expect(view.getByText("Try again")).toHaveStyle({ color: "#1B365D" });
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
