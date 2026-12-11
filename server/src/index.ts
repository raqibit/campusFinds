import mongoose from "mongoose";
import { createApp } from "./app.js";
import { bindCampusDatabase, ensureLocalCampus } from "./config/campus.js";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { startMatchingWorker } from "./services/matching-queue.js";
import { startCampusNotices } from "./services/campus-notices.js";
import { startPushDelivery } from "./services/push-delivery.js";
import { startPickupFinalization } from "./services/handover-completion.js";

async function start() {
  const database = await connectDatabase();
  await bindCampusDatabase();
  if (env.NODE_ENV === "development" && ["127.0.0.1", "localhost", "::1"].includes(database.host ?? "")) {
    await ensureLocalCampus();
  }
  const stopMatchingWorker = startMatchingWorker();
  const stopCampusNotices = startCampusNotices();
  const stopPushDelivery = startPushDelivery();
  const stopPickupFinalization = startPickupFinalization();
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`CampusFind API listening on http://localhost:${env.PORT}`);
  });

  const shutdown = (signal: string) => {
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
  console.error("CampusFind API failed to start", error);
  process.exit(1);
});
