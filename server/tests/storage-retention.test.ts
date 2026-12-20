import assert from "node:assert/strict";
import test from "node:test";

test("cleanup excludes objects from a previous database and recent uploads", async () => {
  const { cleanupWindow } = await import("../src/services/orphaned-uploads.js");
  const created = new Date("2026-01-12T00:00:00Z");
  const now = new Date("2026-01-20T00:00:00Z");
  const eligible = cleanupWindow(created, now);
  assert.equal(eligible(), false);
  assert.equal(eligible(new Date("2026-01-01")), false);
  assert.equal(eligible(created), false);
  assert.equal(eligible(new Date("2026-01-16")), true);
  assert.equal(eligible(new Date("2026-01-19")), false);
  assert.throws(() => cleanupWindow(new Date(NaN), now), /WORKSPACE_AGE_UNKNOWN/);
});
