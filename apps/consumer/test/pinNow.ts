/** Fixes today's date for a test file that names real dates. Timers and promises still run normally. */
export function pinNow(iso: string): void {
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date(iso),
      doNotFake: ["hrtime", "nextTick", "performance", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback", "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout"],
    });
  });
  afterEach(() => { jest.useRealTimers(); });
}
