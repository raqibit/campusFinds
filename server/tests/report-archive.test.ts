import assert from "node:assert/strict";
import test from "node:test";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET ||= "campusfind-unit-test-secret-with-more-than-32-chars";
const { archiveAfterDays, archiveFilter } = await import("../src/services/report-archive.js");

test("report archiving closes only stale open or matched reports", () => {
  const now = new Date("2026-11-25T12:00:00.000Z");
  const filter = archiveFilter(now);
  assert.deepEqual(filter.status.$in, ["open", "matched"]);
  const cutoff = new Date("2026-10-26T12:00:00.000Z");
  assert.deepEqual(filter.$or, [{ happenedAt: { $lte: cutoff } }, { happenedAt: null, createdAt: { $lte: cutoff } }]);
  assert.equal(archiveAfterDays, 30);
});
