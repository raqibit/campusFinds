import assert from "node:assert/strict";
import test from "node:test";
import { abortable, createBackendReadiness, readinessProbe } from "../../lib/backend-readiness";
import { apiRouting, deploymentOrigin, resolveProxyTarget, resolveSiteOrigin, resolveWebMode } from "../../lib/deployment";

test("the API and readiness probe distinguish first connection, startup work and a dropped database", async () => {
  const { readinessIssue } = await import("../src/app.js");
  assert.equal(readinessIssue(false, 2), "starting");
  assert.equal(readinessIssue(false, 1), "starting");
  assert.equal(readinessIssue(true, 1), null);
  assert.equal(readinessIssue(true, 2), "database");
  assert.equal(readinessIssue(true, 0), "database");
  assert.equal(readinessIssue(false, 0), "database");
});

test("a missing API is a configuration error and production ignores demo flags", () => {
  assert.equal(resolveWebMode({ environment: "production", demo: "true" }).mode, "configuration");
  assert.equal(resolveWebMode({ environment: "development" }).mode, "configuration");
  assert.deepEqual(resolveWebMode({ environment: "development", demo: "true", apiBase: "https://api.example.invalid/api" }), {
    mode: "demo", apiBase: "",
  });
});

test("isolated preview fixtures respect maintenance and explicit API settings", () => {
  const preview = { environment: "production", previewFixtures: true };
  assert.deepEqual(resolveWebMode(preview), { mode: "demo", apiBase: "" });
  assert.equal(resolveWebMode({ ...preview, maintenance: "true" }).mode, "maintenance");
  assert.equal(resolveWebMode({ ...preview, apiBase: "invalid" }).mode, "configuration");
  assert.equal(resolveWebMode({ ...preview, apiBase: "https://staging.example.org/api" }).mode, "app");
});

test("direct and same-origin API bases require the expected origin and path", () => {
  const mode = (apiBase: string, proxyEnabled = false) => resolveWebMode({ environment: "production", apiBase, proxyEnabled });
  assert.equal(mode("https://api.example.invalid/api/").apiBase, "https://api.example.invalid/api");
  assert.equal(mode("/api", true).apiBase, "/api");
  for (const base of ["http://localhost:5000/api", "/api", "https://api.example.invalid/api/api", "//api.example.invalid/api", "https://user:pass@api.example.invalid/api"]) {
    assert.equal(mode(base).mode, "configuration");
  }
  assert.equal(deploymentOrigin("https://api.example.invalid/api"), undefined);
  assert.equal(deploymentOrigin("http://127.0.0.1:5000", true), "http://127.0.0.1:5000");
});

test("proxy rejects frontend loops and path prefixes without affecting direct API mode", () => {
  const config = { apiBase: "/api", local: false, site: "https://app.example.org/", hostingNames: ["preview.example.org"] };
  for (const target of [undefined, config.site, "https://PREVIEW.example.org/", "https://api.example.org/api", "http://127.0.0.1:5000"]) {
    assert.throws(() => resolveProxyTarget({ ...config, target }), /API_PROXY_TARGET/);
  }
  assert.equal(resolveProxyTarget({ ...config, target: "https://api.example.org/" }), "https://api.example.org");
  assert.equal(resolveProxyTarget({ ...config, apiBase: "https://api.example.org/api", target: config.site }), undefined);
});

test("a production site URL is HTTPS and does not fall back to localhost", () => {
  assert.equal(resolveSiteOrigin({ local: false, siteUrl: "http://localhost:3000" }), undefined);
  assert.equal(resolveSiteOrigin({ local: false, vercelProductionHost: "campusfind.example.invalid" }), "https://campusfind.example.invalid");
});

test("readiness shares the startup probe and lets a cancelled read detach", async () => {
  let probes = 0;
  const readiness = createBackendReadiness({
    online: () => true,
    startupMs: 1500,
    baseDelayMs: 2,
    probe: async () => ++probes === 1 ? "unavailable" : "ready",
  });
  const phases = [readiness.getSnapshot().phase];
  readiness.subscribe(() => phases.push(readiness.getSnapshot().phase));
  const startup = readiness.ensure();
  assert.equal(startup, readiness.ensure());
  const request = new AbortController();
  const detached = abortable(startup, request.signal);
  request.abort();
  await assert.rejects(detached, { name: "AbortError" });
  assert.equal((await startup).phase, "connected");
  assert.equal(probes, 2);
  assert.equal(readiness.getSnapshot().revision, 0);
  assert.equal(phases[0], "checking");
  assert.equal(phases.includes("starting"), false);
});

test("only an explicit startup response announces a cold start", async t => {
  const phases: string[] = [];
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) return Response.json({
      service: "campusfind-api", status: "not_ready", reason: "starting",
    }, { status: 503 });
    return Response.json({ service: "campusfind-api", status: "ready" });
  });
  const readiness = createBackendReadiness({
    online: () => true, startupMs: 2000, baseDelayMs: 1,
    probe: signal => readinessProbe("/ready", signal),
  });
  readiness.subscribe(() => phases.push(readiness.getSnapshot().phase));
  await readiness.ensure();
  assert.deepEqual(phases, ["starting", "connected"]);
  await readiness.resume();
  assert.equal(calls, 2);
});

test("restricted previews and missing routes fail promptly and recover on deliberate retry", async t => {
  let status = 403;
  const mock = t.mock.method(globalThis, "fetch", async () =>
    status === 200 ? Response.json({ service: "campusfind-api", status: "ready" }) : new Response(null, { status }));
  for (const code of [401, 403, 404, 405]) {
    status = code;
    const readiness = createBackendReadiness({
      online: () => true, startupMs: 500, baseDelayMs: 1, probe: signal => readinessProbe("/ready", signal),
    });
    const before = mock.mock.callCount();
    const state = await readiness.ensure();
    assert.equal(state.phase, code < 404 ? "access" : "configuration");
    assert.equal(state.retrying, false);
    await readiness.resume();
    assert.equal(mock.mock.callCount(), before + 1);
    status = 200;
    assert.equal((await readiness.ensure(true)).revision, 1);
    readiness.offline();
  }
});

test("going offline cancels a stale probe and tab resume shares one reconnect", async () => {
  let online = true;
  let probes = 0;
  const readiness = createBackendReadiness({
    online: () => online, startupMs: 2000,
    probe: async signal => {
      if (++probes === 1) await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve()));
      return "ready";
    },
  });
  const stale = readiness.ensure();
  await Promise.resolve();
  online = false;
  readiness.offline();
  assert.equal((await stale).phase, "offline");
  online = true;
  const next = readiness.resume();
  assert.equal(readiness.resume(), next);
  assert.equal((await next).phase, "restored");
  assert.equal(probes, 2);
  readiness.offline();
});

test("a database outage exhausts one window and a manual retry restores reads", async () => {
  let available = false;
  const readiness = createBackendReadiness({
    online: () => true,
    startupMs: 100,
    baseDelayMs: 5,
    probe: async () => available ? "ready" : "database",
  });
  await readiness.ensure();
  assert.equal(readiness.getSnapshot().phase, "database");
  assert.equal(readiness.getSnapshot().retrying, false);
  available = true;
  assert.equal((await readiness.recover()).phase, "database");
  assert.equal((await readiness.ensure(true)).phase, "restored");
  assert.equal(readiness.getSnapshot().revision, 1);
  readiness.offline();
});

test("readiness recognises the API contract and ignores gateway HTML", async t => {
  const controller = new AbortController();
  const mock = t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    assert.equal(init?.credentials, "same-origin");
    return Response.json({
      service: "campusfind-api", status: "not_ready", reason: "database",
    }, { status: 503 });
  });
  assert.equal(await readinessProbe("/ready", controller.signal), "database");
  mock.mock.mockImplementation(async () => new Response("Gateway unavailable", { status: 502 }));
  assert.equal(await readinessProbe("/ready", controller.signal), "unavailable");
});

test("one target routes through /api and legacy production URLs cannot silently change hosts", () => {
  const origin = "https://backend.example.org";
  const routing = { apiBase: "/api", target: origin };
  assert.deepEqual(apiRouting(undefined, origin, true), routing);
  assert.deepEqual(apiRouting(origin + "/api/", undefined, true), routing);
  assert.deepEqual(apiRouting("/api", origin, true), routing);
  assert.equal(apiRouting(undefined, undefined, true).apiBase, undefined);
  assert.equal(apiRouting(origin + "/api", undefined, false).apiBase, origin + "/api");
  assert.throws(() => apiRouting(origin + "/api", "https://other.example.org", true));
  assert.throws(() => apiRouting("https://user:pass@backend.example.org/api", undefined, true));
  assert.throws(() => resolveProxyTarget({ ...routing, site: origin, local: false }));
});

test("a new request after a cold-start timeout reopens one shared readiness window", async t => {
  let calls = 0;
  const readiness = createBackendReadiness({
    online: () => true, startupMs: 40, baseDelayMs: 100,
    probe: async () => ++calls === 1 ? "unavailable" : "ready",
  });
  assert.equal((await readiness.ensure()).phase, "unavailable");
  await readiness.ensure();
  assert.equal(calls, 1);
  const later = Date.now() + 11_000;
  t.mock.method(Date, "now", () => later);
  const retry = readiness.ensure();
  assert.equal(readiness.ensure(), retry);
  assert.equal((await retry).phase, "restored");
  assert.equal(calls, 2);
  readiness.offline();
});

test("an early timer wake cannot add an automatic probe beyond the remaining budget", async t => {
  let calls = 0;
  // Simulate a clock that has not yet advanced when the last timer fires.
  t.mock.method(Date, "now", () => 5000);
  const readiness = createBackendReadiness({
    online: () => true, startupMs: 5, baseDelayMs: 100,
    probe: async () => ++calls === 1 ? "unavailable" : "ready",
  });
  assert.equal((await readiness.ensure()).phase, "unavailable");
  assert.equal(calls, 1);
  readiness.offline();
});

test("a stuck root readiness request cannot block the API route or strand shared readers", async () => {
  let fallbackCalls = 0;
  const readiness = createBackendReadiness({
    online: () => true, startupMs: 1000, probeTimeoutMs: 15,
    probe: () => new Promise(() => {}), // A suspended transport can ignore abort.
    fallbackProbe: async () => { fallbackCalls++; return "ready"; },
  });
  const startup = readiness.ensure();
  assert.equal(readiness.ensure(), startup);
  assert.equal((await startup).phase, "connected");
  assert.equal(fallbackCalls, 1);
  assert.equal(readiness.getSnapshot().waiting, false);
});

test("manual retry interrupts an in-flight check without replacing the shared promise", async () => {
  let cancelled = false;
  const readiness = createBackendReadiness({
    online: () => true, startupMs: 2000,
    probe: signal => new Promise(resolve => signal.addEventListener("abort", () => {
      cancelled = true;
      resolve("unavailable");
    })),
    fallbackProbe: async () => "ready",
  });
  const waiting = readiness.ensure();
  await Promise.resolve();
  assert.equal(readiness.retryNow(), waiting);
  assert.equal(cancelled, true);
  assert.equal((await waiting).phase, "connected");
});

test("a retry wakes the backoff and never bypasses an explicit database or access failure", async () => {
  let calls = 0;
  let alternates = 0;
  const readiness = createBackendReadiness({
    online: () => true, startupMs: 2000, baseDelayMs: 5000,
    probe: async () => ++calls === 1 ? "database" : "access",
    fallbackProbe: async () => { alternates++; return "ready"; },
  });
  readiness.subscribe(() => {
    if (readiness.getSnapshot().phase === "database") queueMicrotask(() => readiness.retryNow());
  });
  assert.equal((await readiness.ensure()).phase, "access");
  assert.equal(alternates, 0);
});

test("quick recovery from one failed request does not flash a global outage notification", async () => {
  const readiness = createBackendReadiness({ online: () => true, startupMs: 500, probe: async () => "ready" });
  await readiness.ensure();
  const phases: string[] = [];
  readiness.subscribe(() => phases.push(readiness.getSnapshot().phase));
  await readiness.recover();
  assert.deepEqual(phases, ["checking", "connected"]);
});
