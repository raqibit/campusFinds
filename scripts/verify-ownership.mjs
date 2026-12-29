// Run with node --import tsx scripts/verify-ownership.mjs against the loopback worker.
// No database, production application secrets, or actual claims are required.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { compareClues, privateModelAllowed } from "../server/src/services/ownership.ts";

const url = "http://127.0.0.1:8081";
assert.ok(privateModelAllowed(url));
Object.assign(process.env, { NODE_ENV: "test", LOCAL_AI_URL: url, JWT_SECRET: randomUUID() });
const { embedText } = await import("../server/src/services/local-ai.ts");

const deadline = Date.now() + 240_000;
for (;;) {
  try {
    const vector = await embedText("Synthetic warmup", 10000);
    assert.equal(vector.length, 384);
    assert.ok(Math.abs(Math.hypot(...vector) - 1) < 0.001);
    break;
  } catch (error) {
    if (Date.now() >= deadline || error.cause?.code !== "ECONNREFUSED") throw error;
    await delay(1000);
  }
}

let calls = 0;
const infer = text => {
  calls++;
  return embedText(text, 1500);
};
// A singular and plural noun avoid the lexical shortcut while
// preserving the meaning. Both vectors must come from the real text model.
const hint = await compareClues("black leather wallet", "", "black leather wallets", infer);
assert.equal(calls, 2);
assert.match(hint, /^Local AI suggests similar wording — verify manually$/);
const similar = await compareClues("blue wallet", "", "blue wallet", infer);
assert.equal(similar, "Exact private clue");
assert.equal(calls, 2);
assert.match(await compareClues("Red zip", "", "Blue zip", infer), /conflicting/);
assert.equal(calls, 2);
assert.equal(await compareClues("Bird sticker", "", "plain charging cable", infer), "Compare private clues manually");
assert.equal(calls, 4);
console.log("Verified local embeddings, conflicting clues, exact matches and unrelated evidence.");
