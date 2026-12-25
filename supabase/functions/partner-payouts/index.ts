import { PARTNERS, setUpPay } from "../_shared/payouts.ts";

// A store sets up where it's paid, on Stripe's own pages. _shared/payouts.ts has the rules.
Deno.serve((req) => setUpPay(req, PARTNERS));
