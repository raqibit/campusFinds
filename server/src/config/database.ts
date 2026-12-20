import mongoose from "mongoose";
import { env } from "./env.js";

export async function connectDatabase() {
  if (!env.MONGODB_URI) throw new Error("ATLAS_CONFIGURATION_REQUIRED");
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGODB_URI, {
    // Only versioned migrations may create collections or indexes.
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 20,
  });
  // Never silently redirect a legacy deployment to a different database.
  if (mongoose.connection.name === "test") {
    console.warn("ATLAS_DEFAULT_DATABASE: verify the database name in MONGODB_URI before moving any records.");
  }
  return mongoose.connection;
}
