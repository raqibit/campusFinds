import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { assertTestDatabase, configureTestDatabase, connectTestDatabase } from "./support/test-database.js";

test("a fresh workspace boots without samples, detects a reset and protects surviving records", {
  skip: process.env.RUN_API_INTEGRATION_TESTS !== "1",
}, async t => {
  const name = configureTestDatabase();
  const { default: mongoose, Types } = await import("mongoose");
  const { initializeDatabase, databaseReadiness, maintenanceWorkspace } = await import("../src/services/database-state.js");
  const { verifyMigrations } = await import("../src/migrations/runner.js");
  const { createApp } = await import("../src/app.js");
  const { db } = await connectTestDatabase({ autoIndex: false });
  assert.ok(db && db.databaseName === name);
  t.after(async () => {
    assertTestDatabase(process.env.NODE_ENV, db.databaseName);
    await db.dropDatabase();
    await mongoose.disconnect();
  });

  // Match an Atlas workspace where an empty users collection was created by hand.
  await db.createCollection("users");
  await assert.rejects(maintenanceWorkspace(db), /DATABASE_NOT_INITIALIZED/);
  assert.deepEqual((await db.listCollections().toArray()).map(row => row.name), ["users"]);
  const runs = await Promise.all([initializeDatabase(db), initializeDatabase(db)]);
  assert.equal(runs.flat().length, 6);
  assert.deepEqual(await initializeDatabase(db), []);
  assert.deepEqual(await verifyMigrations(db, "UI"), { pending: [], missingIndexes: [], campusBound: true });
  const workspace = await maintenanceWorkspace(db);
  assert.ok(workspace.createdAt instanceof Date);
  assert.equal(await db.collection("universities").countDocuments(), 1);
  assert.equal(await db.collection("users").countDocuments(), 0);
  assert.equal(await db.collection("reports").countDocuments(), 0);
  assert.equal(await db.collection("campusfind_migrations").countDocuments(), runs.flat().length);

  let time = 0;
  const workspaceReady = databaseReadiness(db, () => time);
  const probe = workspaceReady();
  assert.equal(probe, workspaceReady());
  assert.equal(await probe, true);
  const server = createApp({ workspaceReady }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const get = (path: string) => fetch("http://127.0.0.1:" + address.port + path);
  try {
    assert.equal((await get("/ready")).status, 200);
    const alias = await get("/api/ready");
    assert.equal(alias.status, 200);
    assert.deepEqual(await alias.json(), { status: "ready", service: "campusfind-api" });
    const page = await get("/api/reports?limit=1");
    assert.equal(page.status, 200);
    assert.equal((await page.json()).meta.total, 0);

    const campus = await db.collection("universities").findOne({ _id: workspace._id });
    assert.ok(campus);
    await db.collection("universities").deleteOne({ _id: campus._id });
    time += 31_000;
    assert.equal((await get("/health")).status, 200);
    const unavailable = await get("/ready");
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).reason, "database");
    const aliasDown = await get("/api/ready");
    assert.equal(aliasDown.status, 503);
    assert.equal((await aliasDown.json()).reason, "database");
    assert.equal((await get("/api/reports")).status, 503);
    await assert.rejects(initializeDatabase(db), /CAMPUS_RECONCILIATION_REQUIRED/);
    await assert.rejects(maintenanceWorkspace(db), /DATABASE_NOT_INITIALIZED/);
    assert.equal(await db.collection("universities").countDocuments(), 0);
    await db.collection("universities").insertOne(campus);
    time += 3_000;
    assert.equal((await get("/ready")).status, 200);

    // A missing ledger must also stop requests, even with a live connection.
    await db.collection("campusfind_migrations").deleteMany({});
    time += 31_000;
    assert.equal((await get("/ready")).status, 503);
    await db.collection("universities").deleteOne({ _id: campus._id });
    const linked = { _id: new Types.ObjectId(), university: campus._id };
    await db.collection("users").insertOne(linked);
    await assert.rejects(initializeDatabase(db), /CAMPUS_RECONCILIATION_REQUIRED/);
    assert.equal(await db.collection("universities").countDocuments(), 0);
    assert.deepEqual(await db.collection("users").findOne({ _id: linked._id }), linked);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
