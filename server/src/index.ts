import mongoose from "mongoose";
import { createApp } from "./app.js";
import { bindCampusDatabase, ensureLocalCampus } from "./config/campus.js";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { runMigrations } from "./migrations/runner.js";
import { startMatchingWorker } from "./services/matching-queue.js";
import { startCampusNotices } from "./services/campus-notices.js";
import { startPushDelivery } from "./services/push-delivery.js";
import { startPickupFinalization } from "./services/handover-completion.js";

async function start() {
  let started = false;
  const app = createApp({ started: () => started });
  const server = app.listen(env.PORT, () => {
    console.info(JSON.stringify({ event: "api_listening", port: env.PORT }));
  });
  server.on("error", (issue: NodeJS.ErrnoException) => {
    console.error(JSON.stringify({ event: "api_listen_failed", code: issue.code }));
    process.exit(1);
  });
  const database = await connectDatabase();
  await bindCampusDatabase();
  if (env.NODE_ENV === "production") {
    if (!database.db) throw new Error("DATABASE_UNAVAILABLE");
    const applied = await runMigrations(database.db);
    if (applied.length) console.info(JSON.stringify({ event: "migrations_complete", applied }));
  } else if (env.NODE_ENV === "development" && ["127.0.0.1", "localhost", "::1"].includes(database.host ?? "")) {
    await ensureLocalCampus();
  }
  const stopMatchingWorker = startMatchingWorker();
  const stopCampusNotices = startCampusNotices();
  const stopPushDelivery = startPushDelivery();
  const stopPickupFinalization = startPickupFinalization();
  started = true;
  console.info(JSON.stringify({ event: "api_ready" }));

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
  console.error(JSON.stringify({ event: "api_start_failed", diagnostic, errorName }));
  process.exit(1);
});
