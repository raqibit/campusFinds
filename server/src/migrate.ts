import mongoose from "mongoose";
import { parseArgs } from "node:util";
import { bindCampusDatabase } from "./config/campus.js";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { runMigrations, verifyMigrations } from "./migrations/runner.js";

async function main() {
  const { values } = parseArgs({ options: { check: { type: "boolean" } } });
  const { db } = await connectDatabase({ autoIndex: false });
  if (!db) throw new Error("DATABASE_UNAVAILABLE");
  if (values.check) {
    const verification = await verifyMigrations(db, env.CAMPUS_SHORT_NAME);
    console.info(JSON.stringify({ event: "migration_verification", ...verification }));
    if (!verification.campusBound || verification.pending.length || verification.missingIndexes.length) process.exitCode = 1;
    return;
  }
  await bindCampusDatabase();
  const applied = await runMigrations(db);
  console.info(JSON.stringify({ event: "migrations_complete", applied }));
}

void main().catch((issue: unknown) => {
  const diagnostic = issue instanceof Error && /^[A-Z_]{8,60}$/.test(issue.message) ? issue.message : "MIGRATION_FAILED";
  console.error(JSON.stringify({ event: "migration_failed", diagnostic }));
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
