import { DRIVERS, setUpPay } from "../_shared/payouts.ts";

// A driver sets up where they're paid, on Stripe's own pages. _shared/payouts.ts has the rules.
Deno.serve((req) => setUpPay(req, DRIVERS));
