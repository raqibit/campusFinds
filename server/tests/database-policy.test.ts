import assert from "node:assert/strict";
import test from "node:test";
import { connectWithRetry, isTransientDatabaseError } from "../src/config/database-policy.js";
import { validFieldShape } from "../src/middleware/input-shape.js";

test("field validation preserves text and bounds structural input", () => {
  assert.ok(validFieldShape({ messages: [{ text: "Meet at 3.30 near the $ sign." }] }));
  for (const key of ["a.b", "$key", "__proto__", "constructor", "prototype", "bad\0field"]) {
    assert.equal(validFieldShape({ data: [{ [key]: 1 }] }), false);
  }
  let deep: unknown = {};
  for (let i = 0; i < 18; i++) deep = [deep];
  assert.equal(validFieldShape(deep), false);
  assert.equal(validFieldShape(Array(4097).fill("x")), false);
});

test("startup retries transient failures twice and immediately surfaces configuration errors", async () => {
  const transient = Object.assign(new Error(), { name: "MongoNetworkError" });
  const auth = Object.assign(new Error(), { name: "MongoServerError", code: 18 });
  const pauses: number[] = [];
  const wait = async (ms: number) => { pauses.push(ms); };
  const result = await connectWithRetry(async () => {
    if (pauses.length < 2) throw transient;
    return "connected";
  }, wait);
  assert.equal(result, "connected");
  assert.deepEqual(pauses, [750, 1500]);
  pauses.length = 0;
  await assert.rejects(connectWithRetry(async () => { throw auth; }, wait), auth);
  assert.deepEqual(pauses, []);
  await assert.rejects(connectWithRetry(async () => { throw transient; }, wait), transient);
  assert.equal(pauses.length, 2);
  assert.ok(isTransientDatabaseError(Object.assign(new Error(), { name: "MongoServerError", code: 50 })));
  assert.equal(isTransientDatabaseError(Object.assign(new Error(), { name: "MongoServerError", code: 11000 })), false);
});
