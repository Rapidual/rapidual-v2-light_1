/**
 * Moves "now" forward by CLOCK_DAYS, so a test that only passes this month fails today.
 *   CLOCK_DAYS=400 NODE_OPTIONS="--require $PWD/scripts/shift-clock.cjs" pnpm exec vitest run
 *   CLOCK_DAYS=400 pnpm --filter @rapidual/consumer test
 * Dates written out in full aren't touched. Only `new Date()` and `Date.now()` are.
 */
const offset = Number(process.env.CLOCK_DAYS || 0) * 86_400_000;
if (offset) {
  const Real = globalThis.Date;
  globalThis.Date = class Date extends Real {
    constructor(...args) {
      if (args.length > 0) super(...args);
      else super(Real.now() + offset);
    }
    static now() {
      return Real.now() + offset;
    }
  };
}
