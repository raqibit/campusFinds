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

  if (Date.parse(process.env.CHECK_PROVIDERS_UNTIL ?? "") > Date.now()) void checkProviders();

  const shutdown = (signal: string) => {
    started = false;
    console.log(`${signal} received; closing CampusFind API.`);
    void Promise.allSettled([stopMatchingWorker(), stopCampusNotices(), stopPushDelivery(), stopPickupFinalization()]).finally(() => {
      server.close(() => {
        void mongoose.disconnect().finally(() => process.exit(0));
      });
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
