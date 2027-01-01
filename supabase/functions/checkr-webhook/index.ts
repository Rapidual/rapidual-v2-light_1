import { driverChecks } from "../_shared/driverChecks.ts";
import { handleRequest } from "./handler.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const { config, client, find, save } = driverChecks();

serve("checkr-webhook", async (req) => {
  const limited = await rateLimit(req, "checkr-webhook");
  if (limited) return limited;
  return handleRequest(req, {
  checkr: config && client ? { client, webhookKey: config.webhookKey } : null,
  now: () => new Date(),
  find: (candidate) => find({ candidate }),
  save,
});
});
