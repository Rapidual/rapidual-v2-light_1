import { PARTNERS, payEveryone } from "../_shared/payouts.ts";
import { serve } from "../_shared/crash.ts";

// Called by partner_payouts_tick() in the database, once a day, when a store is due money.
serve("run-partner-payouts", (req) => payEveryone(req, PARTNERS));
