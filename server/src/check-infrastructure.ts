import mongoose from "mongoose";
import { parseArgs } from "node:util";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { verifyCampusEmail } from "./services/email.js";
import { inspectReportVisibility } from "./services/report-visibility.js";
import { verifyMigrations } from "./migrations/runner.js";

const { values } = parseArgs({ options: { database: { type: "boolean" }, smtp: { type: "boolean" }, reports: { type: "boolean" } } });
const both = !values.database && !values.smtp && !values.reports;

function failureCode(issue: unknown) {
  if (issue && typeof issue === "object" && "code" in issue && typeof issue.code === "string" && /^[A-Z_]{3,40}$/.test(issue.code)) return issue.code;
  if (issue instanceof Error && /^[A-Za-z]{3,48}$/.test(issue.name)) return issue.name;
  return "CONNECTION_FAILED";
}

async function checkDatabase() {
  const uri = env.MONGODB_URI;
  if (/[<>]|%3c(?:db[_ -])?(?:username|password)%3e|YOUR_(?:USER|PASS)|CHANGEME|replace-me/i.test(uri)) {
    throw Object.assign(new Error("Database connection string contains a placeholder."), { code: "DATABASE_PLACEHOLDER" });
  }
  try {
    const connection = await connectDatabase();
    const { db } = connection;
    if (!db) throw new Error("DATABASE_UNAVAILABLE");
    await db.command({ ping: 1 });
    console.log("MongoDB Atlas connection verified.");
    if (values.reports) {
      const state = await verifyMigrations(db, env.CAMPUS_SHORT_NAME);
      console.log(JSON.stringify({ event: "database_check", ...state }));
      if (!state.campusBound || state.pending.length || state.missingIndexes.length) {
        process.exitCode = 1;
        return;
      }
      console.log(JSON.stringify({ event: "report_visibility", ...await inspectReportVisibility(db) }));
    }
  } finally {
    await mongoose.disconnect();
  }
}

async function check(label: string, operation: () => Promise<void>) {
  try {
    await operation();
  } catch (issue) {
    process.exitCode = 1;
    console.error(`${label} check failed (${failureCode(issue)}).`);
  }
}

await Promise.all([
  ...(both || values.database || values.reports ? [check("Database", checkDatabase)] : []),
  ...(both || values.smtp ? [check("SMTP", async () => {
    await verifyCampusEmail();
    console.log("SMTP connection verified. Sender acceptance can be checked with a test email.");
  })] : []),
]);
