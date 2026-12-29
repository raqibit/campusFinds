import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { sensitiveText, stripedRegion } from "../../lib/photo-privacy";
import { compareClues, privateModelAllowed } from "../src/services/ownership.js";
import { createRequestHealth } from "../src/services/request-health.js";

test("private hints abstain on negation or conflicting details and never require an AI service", async () => {
  assert.match(await compareClues("Small tear by zipper", "", "Ripped by the zip"), /matching terms/);
  assert.match(await compareClues("Red 5622 wallet", "Red 5623 wallet", ""), /conflicting/);
  assert.match(await compareClues("Blue mark", "", "No blue mark"), /manually/);
  assert.match(await compareClues("Blue mark", "", "Red mark"), /conflicting/);
  assert.match(await compareClues("Blue mark", "", "Indigo dot", async () => [1, 0]), /Local AI/);
  assert.match(await compareClues("Blue mark", "", "Indigo dot", async () => { throw Error(); }), /manually/);
  assert.equal(privateModelAllowed("http://127.0.0.1:8081"), true);
  for (const url of [undefined, "https://localhost.example.org", "https://localhost@remote.example.org", "file:///tmp"]) {
    assert.equal(privateModelAllowed(url), false);
  }
});

test("on-device privacy check flags identifier patterns and high contrast codes", () => {
  for (const text of ["Matric no", "a@example.org", "012 345 6789", "000001"]) assert.ok(sensitiveText(text));
  assert.equal(sensitiveText("Dark wallet in the library"), false);
  const data = new Uint8ClampedArray(80 * 10 * 4);
  assert.equal(stripedRegion(data, 80, 10), false);
  for (let i = 0; i < data.length; i += 16) data.fill(255, i, i + 8);
  assert.equal(stripedRegion(data, 80, 10), true);
});

test("server health separates errors from rejected requests and expires old minutes", () => {
  const health = createRequestHealth();
  health.record(404, 20, 0);
  health.record(502, 2000, 60_000);
  assert.deepEqual(health.snapshot(60_000), { requests: 2, slow: 1, errors: 1 });
  assert.deepEqual(health.snapshot(15 * 60_000), { requests: 1, slow: 1, errors: 1 });
  assert.deepEqual(health.snapshot(16 * 60_000), { requests: 0, slow: 0, errors: 0 });
});

test("push uses generic lock-screen text and opens alerts without navigating away from an active draft", async () => {
  const events = new Map<string, (event: object) => void>();
  const origin = "https://campus.example";
  const opened: string[] = [];
  const notices: string[] = [];
  const messages: string[] = [];
  const windows: object[] = [];
  runInNewContext(readFileSync("public/campusfind-sw.js", "utf8"), {
    URL, self: {
      location: { origin },
      addEventListener: events.set.bind(events),
      clients: { matchAll: async () => windows, openWindow: async (url: string) => opened.push(url) },
      registration: { showNotification: async (_title: string, value: { body: string }) => notices.push(value.body) },
    },
  });
  async function fire(name: string) {
    let task: Promise<unknown> | undefined;
    events.get(name)!({ data: "private message", notification: { close() {} }, waitUntil(p: Promise<unknown>) { task = p; } });
    assert.ok(task);
    await task;
  }
  await fire("push");
  assert.deepEqual(notices, ["You have a new campus update."]);
  await fire("notificationclick");
  assert.deepEqual(opened, [origin + "/?view=alerts"]);
  windows.push({ url: origin + "/?post=lost", focus: async () => ({}), postMessage: (msg: { type: string }) => messages.push(msg.type) });
  await fire("notificationclick");
  assert.equal(opened.length, 1);
  assert.deepEqual(messages, ["campusfind:open-alerts"]);
});
