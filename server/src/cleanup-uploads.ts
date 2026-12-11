import { bindCampusDatabase } from "./config/campus.js";
import mongoose from "mongoose";
import { connectDatabase } from "./config/database.js";
import { cleanupOrphanedUploads } from "./services/orphaned-uploads.js";

async function runCleanup() {
  await connectDatabase();
  await bindCampusDatabase();
  try {
    const deleted = await cleanupOrphanedUploads();
    console.info(`Removed ${deleted} unattached upload${deleted === 1 ? "" : "s"}.`);
  } finally {
    await mongoose.disconnect();
  }
}

runCleanup().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  console.error(`CampusFind upload cleanup failed (${errorName}).`);
  process.exitCode = 1;
  void mongoose.disconnect();
});
