// Run against a disposable local mongod. Never accept an application URI or existing database name.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mongoose from "mongoose";

const port = Number(process.env.DRILL_PORT || "27439");
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const uri = "mongodb://127.0.0.1:" + port + "/?directConnection=true";
const run = randomUUID().replaceAll("-", "");
const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const source = client.db("campusfind_drill_" + run);
const target = client.db("campusfind_restore_" + run);
const directory = await mkdtemp(join(tmpdir(), "campusfind-drill-"));
const archive = "--archive=" + join(directory, "test.gz");
const options = ["--uri=" + uri, "--gzip", archive, "--quiet"];
const created = [];
try {
  await client.connect();
  for (const db of [source, target]) {
    assert.equal((await db.listCollections().toArray()).length, 0);
    created.push(db);
  }
  const ids = Array.from({ length: 7 }, () => new mongoose.Types.ObjectId());
  const fixtures = {
    users: [{ _id: ids[0], role: "student" }, { _id: ids[1], role: "student" }],
    reports: ["lost", "found"].map((type, i) => ({ _id: ids[i + 2], type, reporter: ids[i], status: "returned" })),
    matches: [{ _id: ids[4], lostReport: ids[2], foundReport: ids[3] }],
    claims: [{ _id: ids[5], match: ids[4], claimant: ids[0], status: "approved" }],
    handovers: [{ _id: ids[6], claim: ids[5], completedAt: new Date() }],
  };
  for (const [name, docs] of Object.entries(fixtures)) await source.collection(name).insertMany(docs);
  await source.collection("claims").createIndex({ match: 1, claimant: 1 }, { unique: true });
  await source.collection("handovers").createIndex({ claim: 1 }, { unique: true });
  execFileSync("mongodump", [...options, "--db=" + source.databaseName], { timeout: 60000 });
  execFileSync("mongorestore", [...options, "--stopOnError", "--nsFrom=" + source.databaseName + ".*",
    "--nsTo=" + target.databaseName + ".*"], { timeout: 60000 });
  for (const name of Object.keys(fixtures)) {
    const snapshot = async db => ({
      rows: await db.collection(name).find().sort({ _id: 1 }).toArray(),
      indexes: (await db.collection(name).indexes()).sort((a, b) => a.name.localeCompare(b.name)),
    });
    assert.deepEqual(await snapshot(target), await snapshot(source));
  }
  console.log("Restore verified across five synthetic collections, seven linked documents and all indexes.");
} finally {
  try { for (const db of created) await db.dropDatabase(); }
  finally { await client.close(); await rm(directory, { recursive: true, force: true }); }
}
