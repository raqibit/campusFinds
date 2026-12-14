import mongoose from "mongoose";
import { env } from "./env.js";

export async function connectDatabase({ autoIndex = env.NODE_ENV !== "production" } = {}) {
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGODB_URI, {
    autoIndex,
    autoCreate: autoIndex,
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 20,
  });
  return mongoose.connection;
}
