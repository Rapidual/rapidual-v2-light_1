import { DRIVERS, payEveryone } from "../_shared/payouts.ts";
import { serve } from "../_shared/crash.ts";

// Called by driver_payouts_tick() in the database, once a day, when a driver is due pay.
serve("run-driver-payouts", (req) => payEveryone(req, DRIVERS));
