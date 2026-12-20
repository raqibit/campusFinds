import { maintenanceWorkspace } from "./services/database-state.js";
import mongoose from "mongoose";
import { parseArgs } from "node:util";
import { connectDatabase } from "./config/database.js";
import { cleanupOrphanedUploads } from "./services/orphaned-uploads.js";

async function runCleanup() {
  const { values } = parseArgs({ options: { apply: { type: "boolean" } } });
  try {
    const { db } = await connectDatabase();
    if (!db) throw new Error("DATABASE_UNAVAILABLE");
    const workspace = await maintenanceWorkspace(db);
    const count = await cleanupOrphanedUploads({ workspaceCreatedAt: workspace.createdAt, apply: Boolean(values.apply) });
    console.info(JSON.stringify({ event: "upload_cleanup", apply: Boolean(values.apply), unattached: count }));
  } finally {
    await mongoose.disconnect();
  }
}

runCleanup().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  console.error(`CampusFind upload cleanup failed (${errorName}).`);
  process.exitCode = 1;
});
