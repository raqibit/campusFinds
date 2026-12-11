import { bindCampusDatabase } from "./config/campus.js";
import mongoose from "mongoose";
import { connectDatabase } from "./config/database.js";
import { archiveExpiredReports } from "./services/report-archive.js";

async function runArchive() {
  await connectDatabase();
  await bindCampusDatabase();
  try {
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
  void mongoose.disconnect();
});
