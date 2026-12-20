import { maintenanceWorkspace } from "./services/database-state.js";
import mongoose from "mongoose";
import { connectDatabase } from "./config/database.js";
import { archiveExpiredReports } from "./services/report-archive.js";

async function runArchive() {
  try {
    const { db } = await connectDatabase();
    if (!db) throw new Error("DATABASE_UNAVAILABLE");
    await maintenanceWorkspace(db);
    const archived = await archiveExpiredReports();
    console.info(`Archived ${archived} inactive report${archived === 1 ? "" : "s"}.`);
  } finally {
    await mongoose.disconnect();
  }
}

runArchive().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  console.error(`CampusFind report archive failed (${errorName}).`);
  process.exitCode = 1;
});
