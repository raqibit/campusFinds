import { setTimeout as delay } from "node:timers/promises";
import { connectWithRetry, databaseOptions } from "./database-policy.js";
import mongoose from "mongoose";
import { env } from "./env.js";

export async function connectDatabase() {
  if (!env.MONGODB_URI) throw new Error("ATLAS_CONFIGURATION_REQUIRED");
  mongoose.set("strictQuery", true);
  await connectWithRetry(() => mongoose.connect(env.MONGODB_URI, databaseOptions), delay);
  // Never silently redirect a legacy deployment to a different database.
  if (mongoose.connection.name === "test") {
    console.warn("ATLAS_DEFAULT_DATABASE: verify the database name in MONGODB_URI before moving any records.");
  }
  return mongoose.connection;
}
