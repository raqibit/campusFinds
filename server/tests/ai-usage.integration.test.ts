import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { configureTestDatabase, connectTestDatabase } from "./support/test-database.js";

if (process.env.RUN_API_INTEGRATION_TESTS !== "1") {
  test("AI quota integration (opt-in)", { skip: "integration tests are opt-in" }, () => {});
} else {
  const name = configureTestDatabase();
  const { env } = await import("../src/config/env.js");
  const { reserveDescriptionRequest } = await import("../src/services/report-assistance.js");
  const { AiUsage } = await import("../src/models/ai-usage.js");
  test("concurrent requests cannot exceed the shared UTC-day budget", async t => {
    const db = await connectTestDatabase();
    t.after(async () => {
      if (db.name === name) await db.dropDatabase();
      await mongoose.disconnect();
    });
    env.AI_DESCRIPTION_DAILY_LIMIT = 3;
    const date = new Date("2026-12-28T12:00:00Z");
    const results = await Promise.all(Array.from({ length: 15 }, () => reserveDescriptionRequest(date)));
    assert.equal(results.filter(Boolean).length, 3);
    assert.equal((await AiUsage.findById("descriptions:2026-12-28"))?.requests, 3);
    assert.equal(await reserveDescriptionRequest(date), false);
    assert.equal(await reserveDescriptionRequest(new Date("2026-12-29T00:00:00Z")), true);
  });
}
