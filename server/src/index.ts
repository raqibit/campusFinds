import { checkProviders } from "./services/provider-check.js";
import mongoose from "mongoose";
import { createApp } from "./app.js";
import { databaseReadiness, initializeDatabase } from "./services/database-state.js";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { startMatchingWorker } from "./services/matching-queue.js";
import { startCampusNotices } from "./services/campus-notices.js";
import { startPushDelivery } from "./services/push-delivery.js";
import { startPickupFinalization } from "./services/handover-completion.js";

const launchedAt = Date.now();
let phase = "listen";
function enterStage(stage: string) {
  phase = stage;
  console.info(JSON.stringify({ event: "api_start_stage", stage, elapsedMs: Date.now() - launchedAt }));
}

async function start() {
  let started = false;
  let workspaceReady = async () => false;
  const app = createApp({ started: () => started, workspaceReady: () => workspaceReady() });
  const server = app.listen(env.PORT, () => {
    console.info(JSON.stringify({ event: "api_listening", port: env.PORT }));
  });
  server.on("error", (issue: NodeJS.ErrnoException) => {
    console.error(JSON.stringify({ event: "api_listen_failed", code: issue.code }));
    process.exit(1);
  });
  enterStage("database");
  const database = await connectDatabase();
  enterStage("migrations");
  if (!database.db) throw new Error("DATABASE_UNAVAILABLE");
  const applied = await initializeDatabase(database.db);
  if (applied.length) console.info(JSON.stringify({ event: "migrations_complete", applied }));
  workspaceReady = databaseReadiness(database.db);
  enterStage("workers");
  const stopMatchingWorker = startMatchingWorker();
  const stopCampusNotices = startCampusNotices();
  const stopPushDelivery = startPushDelivery();
  const stopPickupFinalization = startPickupFinalization();
  started = true;
  console.info(JSON.stringify({ event: "api_ready", elapsedMs: Date.now() - launchedAt }));

  void import("./services/staging-vision-check.js").then(module => module.checkStagingVision())
    .catch(() => console.warn(JSON.stringify({ event: "staging_vision_check", failed: true })));

  if (Date.parse(process.env.CHECK_PROVIDERS_UNTIL ?? "") > Date.now()) void checkProviders();

  // Stop accepting work immediately, then drain in-flight requests and workers.
  // A second signal must not start another disconnect or extend the deadline.
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    started = false;
    console.info(JSON.stringify({ event: "api_stopping", signal }));
    const deadline = setTimeout(() => {
      console.error(JSON.stringify({ event: "api_shutdown_timeout" }));
      process.exit(1);
    }, 25_000);
    deadline.unref();

    const drained = new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
    const tasks = [stopMatchingWorker, stopCampusNotices, stopPushDelivery, stopPickupFinalization];
    void Promise.allSettled([drained, ...tasks.map(stop => Promise.resolve().then(() => stop()))])
      .then(async results => {
        await mongoose.disconnect();
        clearTimeout(deadline);
        const failures = results.filter(result => result.status === "rejected").length;
        console.info(JSON.stringify({ event: "api_stopped", failures }));
        process.exit(failures ? 1 : 0);
      })
      .catch(() => {
        console.error(JSON.stringify({ event: "api_disconnect_failed" }));
        process.exit(1);
      });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((error: unknown) => {
  const diagnostic = error instanceof Error && /^[A-Z_]{8,60}$/.test(error.message) ? error.message : "STARTUP_FAILED";
  const errorName = error instanceof Error ? error.name : "UnknownError";
  console.error(JSON.stringify({ event: "api_start_failed", phase, elapsedMs: Date.now() - launchedAt, diagnostic, errorName }));
  process.exit(1);
});
