import { PARTNERS, setUpPay } from "../_shared/payouts.ts";
import { serve } from "../_shared/crash.ts";

// A store sets up where it's paid, on Stripe's own pages. _shared/payouts.ts has the rules.
serve("partner-payouts", (req) => setUpPay(req, PARTNERS));
