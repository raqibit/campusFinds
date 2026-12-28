import { Enquiry, ContactBlock } from "../models/enquiry.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { mongo } from "mongoose";
import { applyRecoveryBaseline, workspaceModels } from "./recovery-baseline.js";
import { Belonging } from "../models/belonging.js";
import { Report } from "../models/report.js";
import { StaffGrant } from "../models/staff-grant.js";
import { User } from "../models/user.js";
import { hasActiveWorkspace } from "../services/campus-workspace.js";

const migrations = [
  { id: "001-recovery-baseline", apply: applyRecoveryBaseline },
  { id: "002-belongings-and-report-media", apply: async (assertLease: () => void) => {
    assertLease();
    await Belonging.createIndexes();
    assertLease();
    await Report.createIndexes();
  } },
  { id: "003-staff-grants", apply: async (assertLease: () => void) => {
    assertLease();
    await StaffGrant.createIndexes();
  } },
  { id: "004-student-review", apply: async (assertLease: () => void) => {
    assertLease();
    await User.createIndexes();
  } },
  { id: "005-private-enquiries", apply: async (assertLease: () => void) => {
    assertLease();
    await Enquiry.createIndexes();
    assertLease();
    await ContactBlock.createIndexes();
  } },
  // Review databases may already have run 005 before reminders were added.
  { id: "006-collection-reminders", apply: async (assertLease: () => void) => {
    assertLease();
    await Enquiry.collection.createIndex({ reminderAt: 1 }, { sparse: true });
  } },
];
const leaseId = "lease";
const leaseMs = 5 * 60_000;
const renewEveryMs = 30_000;
const waitMs = 60_000;

type MigrationRecord = { _id: string; owner?: string; expiresAt?: Date; completedAt?: Date };

function registry(db: mongo.Db) {
  return db.collection<MigrationRecord>("campusfind_migrations");
}

function databaseCode(issue: unknown) {
  return issue && typeof issue === "object" && "code" in issue ? issue.code : undefined;
}

export async function pendingMigrations(db: mongo.Db) {
  const complete = await registry(db).find({ completedAt: { $exists: true } }, { projection: { _id: 1 }, maxTimeMS: 2000 }).toArray();
  const versions = new Set(complete.map(row => row._id));
  return migrations.filter(migration => !versions.has(migration.id));
}

export async function runMigrations(db: mongo.Db) {
  if (!(await pendingMigrations(db)).length) return [];
  const records = registry(db);
  const owner = randomUUID();
  const deadline = Date.now() + waitMs;
  let acquired = false;
  while (Date.now() < deadline) {
    try {
      const now = new Date();
      const lease = await records.findOneAndUpdate(
        { _id: leaseId, expiresAt: { $lte: now } },
        { $set: { owner, expiresAt: new Date(now.getTime() + leaseMs) } },
        { upsert: true, returnDocument: "after" },
      );
      acquired = lease?.owner === owner;
    } catch (issue) {
      if (databaseCode(issue) !== 11000) throw issue;
    }
    if (acquired) break;
    if (!(await pendingMigrations(db)).length) return [];
    await delay(500 + Math.random() * 500);
  }
  if (!acquired) throw new Error("MIGRATION_LOCK_BUSY");

  let leaseValid = true;
  let renewing: Promise<void> | undefined;
  function assertLease() {
    if (!leaseValid) throw new Error("MIGRATION_LOCK_LOST");
  }
  async function renew() {
    const now = new Date();
    const result = await records.updateOne(
      { _id: leaseId, owner, expiresAt: { $gt: now } },
      { $set: { expiresAt: new Date(now.getTime() + leaseMs) } },
    );
    if (!result.matchedCount) throw new Error("MIGRATION_LOCK_LOST");
  }
  const heartbeat = setInterval(() => {
    if (renewing || !leaseValid) return;
    renewing = renew().catch(() => { leaseValid = false; }).finally(() => { renewing = undefined; });
  }, renewEveryMs);

  const applied: string[] = [];
  try {
    for (const migration of await pendingMigrations(db)) {
      await migration.apply(assertLease);
      await renewing;
      assertLease();
      await renew();
      await records.insertOne({ _id: migration.id, completedAt: new Date() });
      applied.push(migration.id);
    }
    return applied;
  } finally {
    clearInterval(heartbeat);
    await renewing;
    await records.deleteOne({ _id: leaseId, owner }).catch(() => {
      console.warn(JSON.stringify({ event: "migration_lease_release_failed" }));
    });
  }
}

function matchesIndex(index: mongo.IndexDescriptionInfo, keys: Record<string, unknown>, options: Record<string, unknown>) {
  const expected = Object.entries(keys);
  const actual = Object.entries(index.key);
  const weights = index.weights ?? {};
  const text = expected.every(([, value]) => value === "text");
  const sameKeys = text
    ? expected.length === Object.keys(weights).length && expected.every(([key]) => key in weights)
    : expected.length === actual.length && expected.every(([key, direction], i) => actual[i]?.[0] === key && actual[i]?.[1] === direction);
  return sameKeys && Boolean(index.unique) === Boolean(options.unique) && Boolean(index.sparse) === Boolean(options.sparse)
    && index.expireAfterSeconds === options.expireAfterSeconds
    && JSON.stringify(index.partialFilterExpression) === JSON.stringify(options.partialFilterExpression);
}

export async function verifyMigrations(db: mongo.Db, campus: string) {
  const pending = (await pendingMigrations(db)).map(migration => migration.id);
  if (pending.length) return { pending, missingIndexes: [], campusBound: false };

  const campusBound = await hasActiveWorkspace(db, campus);
  const missingIndexes: string[] = [];
  for (const model of [...workspaceModels,Enquiry,ContactBlock]) {
    const declared = model.schema.indexes();
    if (!declared.length) continue;
    let indexes: mongo.IndexDescriptionInfo[];
    try {
      indexes = await db.collection(model.collection.collectionName).indexes();
    } catch (issue) {
      if (databaseCode(issue) !== 26) throw issue;
      indexes = [];
    }
    for (const [keys, options] of declared) {
      if (!indexes.some(index => matchesIndex(index, keys, options))) {
        missingIndexes.push(`${model.collection.collectionName} (${Object.keys(keys).join(", ")})`);
      }
    }
  }
  return { pending, missingIndexes, campusBound };
}
