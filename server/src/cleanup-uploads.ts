import { bindCampusDatabase } from "./config/campus.js";
import mongoose from "mongoose";
import { parseArgs } from "node:util";
import { connectDatabase } from "./config/database.js";
import { cleanupOrphanedUploads } from "./services/orphaned-uploads.js";

async function runCleanup() {
  const { values } = parseArgs({ options: { apply: { type: "boolean" } } });
  await connectDatabase();
  await bindCampusDatabase();
  try {
    const count = await cleanupOrphanedUploads(new Date(), { apply: Boolean(values.apply) });
    console.info(JSON.stringify({ event: "upload_cleanup", apply: Boolean(values.apply), unattached: count }));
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
