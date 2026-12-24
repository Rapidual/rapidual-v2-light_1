import { driverChecks } from "../_shared/driverChecks.ts";
import { handleRequest } from "./handler.ts";

const { config, client, find, save } = driverChecks();

Deno.serve((req) => handleRequest(req, {
  checkr: config && client ? { client, webhookKey: config.webhookKey } : null,
  now: () => new Date(),
  find: (candidate) => find({ candidate }),
  save,
}));
