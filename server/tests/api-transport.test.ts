import assert from "node:assert/strict";
import test from "node:test";

// This module runs in its own test process. All HTTP responses are synthetic.
process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.fixture.invalid/api";
process.env.NEXT_PUBLIC_SAME_ORIGIN_API = "false";
process.env.NEXT_PUBLIC_DEMO_MODE = "false";

test("a pending response cannot be reused after an account change", async t => {
  const { accountChanged, request } = await import("../../lib/api-transport");
  let finish!: (response: Response) => void;
  const next = new Promise<Response>(resolve => { finish = resolve; });
  const network = t.mock.method(globalThis, "fetch", async () => next);
  const pending = request("/auth/me");
  accountChanged();
  finish(Response.json({ data: { user: { id: "previous" } } }));
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(network.mock.callCount(), 1);
});

test("two failed reads share one session rotation and retry once each", async t => {
  const { request } = await import("../../lib/api-transport");
  let rotations = 0;
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    // Web Locks runtimes check the shared cookie before rotating it.
    if (url.endsWith("/auth/me")) return Response.json({}, { status: 401 });
    if (url.endsWith("/auth/refresh")) {
      rotations++;
      return new Response(null, { status: 204 });
    }
    if (++reads <= 2) return Response.json({ error: { code: "AUTH_REQUIRED" } }, { status: 401 });
    return Response.json({ ok: true });
  });
  const results = await Promise.all([request("/cases/mine"), request("/notifications")]);
  assert.deepEqual(results, [{ ok: true }, { ok: true }]);
  assert.equal(rotations, 1);
  assert.equal(reads, 4);
});

test("a refreshed session never automatically replays a write", async t => {
  const { request } = await import("../../lib/api-transport");
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.endsWith("/auth/me")) return Response.json({}, { status: 401 });
    if (url.endsWith("/auth/refresh")) return new Response(null, { status: 204 });
    assert.ok(url.endsWith("/reports"));
    writes++;
    return Response.json({ error: { code: "AUTH_REQUIRED" } }, { status: 401 });
  });
  await assert.rejects(request("/reports", { method: "POST", body: "{}" }), { code: "SESSION_REFRESHED" });
  assert.equal(writes, 1);
});
