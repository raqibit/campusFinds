import assert from "node:assert/strict";
import test from "node:test";
import { scoreLocalReports, type MatchableReport } from "../src/services/matching.js";
import { localVersion } from "../src/services/local-ai.js";

const keys: MatchableReport = { type: "lost", title: "Brass keys", category: "Keys",
  publicDescription: "Green cord with two brass keys", location: { label: "Kenneth Dike Library" },
  happenedAt: "2026-05-01", localFeatures: { version: localVersion, text: [1,0], photos: [[0,1],[1,0]] } };
test("compares eligible gallery photos across positions and falls back to text for a missing photo", () => {
  const result = scoreLocalReports(keys, { ...keys, type: "found", localFeatures: { version: localVersion, text: [1,0], photos: [[1,0]] } });
  assert.equal(result?.factors.image, 100);
  assert.equal(result?.corroborated, true);
  assert.equal(scoreLocalReports(keys, { ...keys, localFeatures: { version: localVersion, text: [1,0], photos: [] } })?.score, 100);
  assert.equal(scoreLocalReports(keys, { ...keys, localFeatures: { version: "older model", text: [1,0] } }), null);
});
test("copying the same picture alone cannot trigger a local-model private alert", () => {
  const lookalike = { ...keys, title: "Spare keyring", publicDescription: "Single ring red ribbon", location: { label: "Unknown", unknown: true }, happenedAt: null };
  assert.equal(scoreLocalReports(keys, lookalike)?.factors.image, 100);
  assert.equal(scoreLocalReports(keys, lookalike)?.corroborated, false);
});
