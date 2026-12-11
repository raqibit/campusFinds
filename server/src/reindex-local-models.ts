import mongoose from "mongoose";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { University } from "./models/university.js";
import { Report } from "./models/report.js";
import { MatchingJob } from "./models/matching-job.js";

async function main() {
  await connectDatabase();
  const campus = await University.findOne({ shortName: env.CAMPUS_SHORT_NAME, active: true }).orFail();
  const eligible = Report.find({ university: campus._id, isSample: { $ne: true }, status: { $in: ["open", "matched"] } })
    .select("_id").lean().cursor();
  let count = 0;
  for await (const report of eligible) {
    await MatchingJob.updateOne({ report: report._id }, { $setOnInsert: { report: report._id, revision: 1 } }, { upsert: true });
    await MatchingJob.updateOne({ report: report._id, status: { $in: ["completed", "failed"] } },
      { $set: { status: "pending", nextRunAt: new Date(), attempts: 0, lockedAt: null, lastError: null }, $inc: { revision: 1 } });
    count++;
  }
  console.log("Requested a matching refresh for " + count + " active reports.");
}
main().catch(err => { console.error(err.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
