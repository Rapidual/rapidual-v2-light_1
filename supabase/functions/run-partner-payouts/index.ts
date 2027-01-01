import { PARTNERS, payEveryone } from "../_shared/payouts.ts";

// Called by partner_payouts_tick() in the database, once a day, when a store is due money.
Deno.serve((req) => payEveryone(req, PARTNERS));
