import { DRIVERS, payEveryone } from "../_shared/payouts.ts";

// Called by driver_payouts_tick() in the database, once a day, when a driver is due pay.
Deno.serve((req) => payEveryone(req, DRIVERS));
