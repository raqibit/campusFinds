import mongoose from "mongoose";
import { parseArgs } from "node:util";
import { env } from "./config/env.js";
import { verifyCampusEmail } from "./services/email.js";
import { inspectReportVisibility } from "./services/report-visibility.js";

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
  const connection = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 6000, connectTimeoutMS: 5000, autoIndex: false });
  try {
    await connection.asPromise();
    await connection.db!.command({ ping: 1 });
    const host = connection.getClient().options.srvHost ?? connection.host ?? "";
    const kind = /\.mongodb\.net$/i.test(host) ? "Atlas" : /^(?:127\.0\.0\.1|localhost|\[?::1\]?)$/.test(host) ? "local MongoDB" : "remote MongoDB";
    console.log(`Database connected (${kind}).`);
    if (values.reports) console.log(JSON.stringify({ event: "report_visibility", ...await inspectReportVisibility(connection.db!) }));
  } finally {
    await connection.close();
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
