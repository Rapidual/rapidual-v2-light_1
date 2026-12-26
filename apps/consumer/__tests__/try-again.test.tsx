import { act, render } from "@testing-library/react-native";
import { LoadState } from "@/components/LoadState";
import { useOnline } from "@/store/online";

const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
beforeEach(() => { jest.useFakeTimers(); useOnline.setState({ online: true }); });
afterEach(() => jest.useRealTimers());

it("loads by itself when our server recovers, asking a little less often each time", async () => {
  const retry = jest.fn();
  const view = await render(<LoadState status="error" what="your orders" onRetry={retry} testID="x" />);
  expect(view.getByText("We can't reach Rapidual right now. It'll load by itself when we can.")).toBeOnTheScreen();
  await wait(10_000);
  expect(retry).toHaveBeenCalledTimes(1);
  await view.rerender(<LoadState status="loading" what="your orders" onRetry={retry} testID="x" />);
  await view.rerender(<LoadState status="error" what="your orders" onRetry={retry} testID="x" />);
  await wait(10_000);
  expect(retry).toHaveBeenCalledTimes(1);
  await wait(10_000);
  expect(retry).toHaveBeenCalledTimes(2);
});

it("waits for the connection instead when the phone has none", async () => {
  useOnline.setState({ online: false });
  const retry = jest.fn();
  const view = await render(<LoadState status="error" what="your orders" onRetry={retry} testID="x" />);
  expect(view.getByText(/Check your connection/)).toBeOnTheScreen();
  await wait(120_000);
  expect(retry).not.toHaveBeenCalled();
});
