import { DRIVERS, setUpPay } from "../_shared/payouts.ts";
import { serve } from "../_shared/crash.ts";

// A driver sets up where they're paid, on Stripe's own pages. _shared/payouts.ts has the rules.
serve("driver-payouts", (req) => setUpPay(req, DRIVERS));
