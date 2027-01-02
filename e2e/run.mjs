import { cleanup } from "./cleanup.mjs";
import { runDeletionFlow } from "./deletion-flow.mjs";
import { runDriveFlow } from "./drive-flow.mjs";
import { runCareFlow } from "./care-flow.mjs";
import { runFriendFlow } from "./friend-flow.mjs";
import { createRunner, loadEnv, summarize, WHERE } from "./lib.mjs";
import { runLifecycleFlow } from "./lifecycle-flow.mjs";
import { runOrderFlow } from "./order-flow.mjs";
import { runPickupNowFlow } from "./pickup-now-flow.mjs";
import { runTamperFlow } from "./tamper-flow.mjs";

const env = loadEnv();
const ctx = createRunner(env);

try {
  await runOrderFlow(ctx);
  await runTamperFlow(ctx);
  await runLifecycleFlow(ctx);
  await runDeletionFlow(ctx);
  // It flips switches for everyone, so never on the hosted project.
  if (WHERE === "Local") await runDriveFlow(ctx);
  if (WHERE === "Local") await runPickupNowFlow(ctx);
  if (WHERE === "Local") await runFriendFlow(ctx);
  if (WHERE === "Local") await runCareFlow(ctx);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  ctx.assert("unhandled error", false, message);
} finally {
  try {
    await cleanup(ctx);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.assert("cleanup threw", false, message);
  }
}

const failed = summarize(ctx);
process.exit(failed ? 1 : 0);
