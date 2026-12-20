import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { env, parseEnv } from "../src/config/env.js";
import { matchingStep, sealFactor, openFactor, setupKey } from "../src/services/staff-factor.js";

test("staff authentication uses the six-digit form of the RFC 6238 SHA-1 vectors", () => {
  const secret = Buffer.from("12345678901234567890");
  assert.equal(setupKey(secret), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(matchingStep(secret, "287082", 59_000), 1);
  assert.equal(matchingStep(secret, "081804", 1111111109000), 37037036);
  assert.throws(() => matchingStep(secret, "287082", 119_000));
});

test("student reviews are off by default and require the managed staff workspace", () => {
  const disabled = { ...process.env, NODE_ENV: "test", FEATURE_STAFF_ACCESS: "false", FEATURE_STUDENT_REVIEW: undefined };
  assert.equal(parseEnv(disabled).FEATURE_STUDENT_REVIEW, false);
  assert.throws(() => parseEnv({ ...disabled, FEATURE_STUDENT_REVIEW: "true" }), /FEATURE_STUDENT_REVIEW/);
});

test("staff credentials stay bound to their grant and separate server key", async () => {
  assert.throws(() => parseEnv({ ...process.env, NODE_ENV: "test", FEATURE_STAFF_ACCESS: "true", STAFF_OWNER_ID: "", STAFF_MFA_KEY: "" }), /STAFF_OWNER_ID.*STAFF_MFA_KEY/);
  const key = randomBytes(32).toString("base64url");
  const before = env.STAFF_MFA_KEY;
  try {
    env.STAFF_MFA_KEY = key;
    const secret = randomBytes(20);
    const factor = await sealFactor(secret, "factor/a");
    assert.deepEqual(await openFactor(factor, "factor/a"), secret);
    await assert.rejects(openFactor(factor, "factor/b"));
    env.STAFF_MFA_KEY = randomBytes(32).toString("base64url");
    await assert.rejects(openFactor(factor, "factor/a"));
  } finally {
    env.STAFF_MFA_KEY = before;
  }
});
