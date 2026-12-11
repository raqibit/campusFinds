import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import mongoose, { Types } from "mongoose";
import { bindCampusDatabase, ensureLocalCampus } from "./config/campus.js";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { Report } from "./models/report.js";
import { University } from "./models/university.js";
import { User } from "./models/user.js";
import { assertSeedAllowed } from "./services/seed-guard.js";

const samples = [
  { id: "wallet", type: "found", title: "Black leather wallet", category: "Wallet", landmark: "Kenneth Dike Library", hoursAgo: 3,
    description: "A black bifold wallet was found near the library entrance.", image: "/campusfind-wallet.png" },
  { id: "charger", type: "lost", title: "USB-C laptop charger", category: "Electronics", landmark: "Faculty of Science", hoursAgo: 6,
    description: "A black 65-watt charger and a braided USB-C cable were left near a lecture-room socket." },
  { id: "id-card", type: "found", title: "Student ID in a clear sleeve", category: "Identity card", landmark: "Students' Union Building", hoursAgo: 9,
    description: "A student ID in a clear sleeve was found outside the Students’ Union Building. The name is kept private." },
  { id: "bag", type: "lost", title: "Navy canvas backpack", category: "Bag", landmark: "Tedder Hall", hoursAgo: 13,
    description: "A navy canvas backpack with two front pockets was last seen in the common room." },
  { id: "keys", type: "found", title: "Silver keys on a split ring", category: "Keys", landmark: "Main Gate", hoursAgo: 18,
    description: "Two silver keys on a plain ring were found near the pedestrian entrance." },
  { id: "earbuds", type: "lost", title: "White wireless earbuds", category: "Electronics", landmark: "Faculty of Arts", hoursAgo: 23,
    description: "White earbuds in a charging case with a blue loop were last seen near the lecture theatre.", image: "/campusfind-essentials.png" },
  { id: "notebook", type: "found", title: "Navy hardcover notebook", category: "Books", landmark: "Bookshop", hoursAgo: 29,
    description: "A navy hardcover notebook with an elastic strap was found near the bookshop." },
  { id: "bottle", type: "lost", title: "Green steel water bottle", category: "Other", landmark: "Sports Complex", hoursAgo: 36,
    description: "A green reusable water bottle with a screw cap was last seen near the sports complex benches." },
] as const;

export async function seedSampleReports(university: Types.ObjectId, now = new Date()) {
  const sampleId = (name: string) => new Types.ObjectId(
    createHash("sha256").update(`campusfind-sample-v1:${university}:${name}`).digest().subarray(0, 12),
  );
  const reporter = sampleId("reporter");
  await User.updateOne({ _id: reporter, university }, {
    $setOnInsert: {
      fullName: "CampusFind samples",
      email: `samples-${university}@campusfind.invalid`,
      matricNumber: "SAMPLE-REPORTS",
      role: "student",
      verified: false,
      suspendedAt: now,
    },
  }, { upsert: true, timestamps: false });

  const result = await Report.bulkWrite(samples.map(sample => {
    const date = new Date(now.getTime() - sample.hoursAgo * 3_600_000);
    return { updateOne: {
      filter: { _id: sampleId(sample.id), university, isSample: true },
      update: { $setOnInsert: {
        reporter,
        type: sample.type,
        title: sample.title,
        category: sample.category,
        publicDescription: sample.description,
        location: { label: sample.landmark },
        happenedAt: date,
        createdAt: date,
        updatedAt: date,
        status: "open",
        imageUrls: "image" in sample ? [sample.image] : [],
      } },
      upsert: true,
      timestamps: false,
    } };
  }));
  return { total: samples.length, inserted: result.upsertedCount };
}

async function main() {
  assertSeedAllowed(process.env.NODE_ENV);
  const database = new URL(env.MONGODB_URI);
  if (database.protocol !== "mongodb:" || !["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)) {
    throw new Error("Sample reports require a local MongoDB database.");
  }
  if (env.CAMPUS_SHORT_NAME !== "UI") throw new Error("These sample reports use University of Ibadan landmarks.");

  try {
    await connectDatabase();
    await bindCampusDatabase();
    await ensureLocalCampus();
    const workspace = await University.findOne({ shortName: "UI", active: true }).select("_id").lean();
    if (!workspace) throw new Error("The University of Ibadan workspace is inactive.");
    const { total, inserted } = await seedSampleReports(workspace._id);
    console.log(`CampusFind sample reports available: ${total}. Added: ${inserted}.`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error("Could not add sample reports.", error instanceof mongoose.mongo.MongoError ? error.name : error);
    process.exitCode = 1;
  });
}
