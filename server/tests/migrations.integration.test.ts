import assert from "node:assert/strict";
import test from "node:test";
import { configureTestDatabase, connectTestDatabase } from "./support/test-database.js";

test("migrations retry incomplete work, preserve records, and stamp a version once", {
  skip: process.env.RUN_API_INTEGRATION_TESTS !== "1",
}, async () => {
  const name = configureTestDatabase();
  const { default: mongoose, Types } = await import("mongoose");
  const { bindCampusDatabase } = await import("../src/services/campus-workspace.js");
  const { pendingMigrations, runMigrations, verifyMigrations } = await import("../src/migrations/runner.js");
  const { db } = await connectTestDatabase({ autoIndex: false });
  assert.ok(db && db.databaseName === name);
  try {
    await bindCampusDatabase();
    const claim = new Types.ObjectId();
    const match = new Types.ObjectId();
    const lostReport = new Types.ObjectId();
    const foundReport = new Types.ObjectId();
    const report = { title: "Keep this legacy report", createdAt: new Date() };
    const reports = db.collection("reports");
    await reports.insertOne({ _id: lostReport, ...report });
    await db.collection("handovers").insertOne({ claim, auditCode: "fixture" });
    await db.collection("claims").insertOne({ _id: claim, match });
    await db.collection("matches").insertOne({ _id: match, lostReport, foundReport });
    await db.collection("forumthreads").insertOne({ title: "Legacy campus discussion" });

    assert.equal((await pendingMigrations(db)).length, 5);
    await assert.rejects(runMigrations(db), /HANDOVER_RECONCILIATION_REQUIRED/);
    assert.equal((await pendingMigrations(db)).length, 5);

    await reports.insertOne({ _id: foundReport, title: "Legacy found report" });
    const runs = await Promise.all([runMigrations(db), runMigrations(db)]);
    assert.deepEqual(runs.flat(), ["001-recovery-baseline", "002-belongings-and-report-media", "003-staff-grants", "004-student-review", "005-member-activity-indexes"]);
    assert.deepEqual(await runMigrations(db), []);
    assert.deepEqual(await verifyMigrations(db, "UI"), { pending: [], missingIndexes: [], campusBound: true });
    const legacy = await reports.findOne({ _id: lostReport });
    assert.equal(legacy?.title, report.title);
    assert.equal(legacy?.handoverClaim.toString(), claim.toString());
    assert.equal((await db.collection("handovers").findOne({ claim }))?.foundReport.toString(), foundReport.toString());
    assert.ok((await db.collection("forumthreads").findOne({ title: "Legacy campus discussion" }))?.university);
    const { inspectReportVisibility } = await import("../src/services/report-visibility.js");
    const campus = await db.collection("universities").findOne({ shortName: "UI" });
    assert.ok(campus);
    const reporter = new Types.ObjectId();
    await db.collection("users").insertOne({ _id: reporter, university: campus._id });
    const visible = { university: campus._id, reporter, status: "open" };
    await reports.insertMany([
      visible, { ...visible, reporter: new Types.ObjectId() },
      { ...visible, status: "archived" }, { ...visible, trashedAt: new Date() },
    ]);
    const plan = await reports.find({ university: campus._id, reporter }).sort({ createdAt: -1, _id: -1 })
      .hint({ university: 1, reporter: 1, createdAt: -1, _id: -1 }).explain("queryPlanner");
    const stages = JSON.stringify(plan.queryPlanner.winningPlan);
    assert.match(stages, /IXSCAN/);
    assert.doesNotMatch(stages, /"stage":"SORT"/);
    assert.deepEqual(await inspectReportVisibility(db), {
      public: 2, samples: 0, trash: 1, archivedOrRejected: 1, outsideBinding: 2, missingReporter: 1,
    });
  } finally {
    await db.dropDatabase();
    await mongoose.disconnect();
  }
});
