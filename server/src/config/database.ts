import mongoose from "mongoose";
import { env } from "./env.js";

export async function connectDatabase({ autoIndex = false } = {}) {
  if (!env.MONGODB_URI) throw new Error("ATLAS_CONFIGURATION_REQUIRED");
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGODB_URI, {
    autoIndex,
    autoCreate: autoIndex,
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 20,
  });
  return mongoose.connection;
}
