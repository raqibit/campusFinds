import assert from "node:assert/strict";
import test from "node:test";

test("safe API reads recover and writes are sent once after an ambiguous timeout", async t => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://127.0.0.1:5000/api";
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { hostname: "127.0.0.1", href: "http://127.0.0.1:3000/" } },
  });
  const { getPublicReport, register, searchReports } = await import("../../lib/api");
  const { backend } = await import("../../lib/connection");
  t.after(() => backend.offline());
  const requests: string[] = [];
  let reads = 0;
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (input: string, options?: RequestInit) => {
    const path = new URL(input).pathname;
    requests.push(path);
    if (path === "/ready") {
      return Response.json({ service: "campusfind-api", status: "ready" });
    }
    if (path === "/api/reports") {
      assert.equal(new Headers(options?.headers).has("x-campusfind-client"), false);
      if (++reads === 1) return new Response("Render restart", { status: 502 });
      return Response.json({ data: [], meta: { total: 0 } });
    }
    if (path === "/api/reports/report-id") return Response.json({ data: [] });
    if (path === "/api/auth/register") {
      writes++;
      assert.equal(options?.method, "POST");
      assert.equal(new Headers(options?.headers).get("x-campusfind-client"), "1");
      return new Response("Gateway timeout", { status: 504 });
    }
    throw new Error("Unexpected fixture URL.");
  });
  assert.equal((await searchReports({ q: "wallet" })).meta.total, 0);
  assert.equal(reads, 2);
  assert.deepEqual(requests, ["/api/reports", "/ready", "/api/reports"],
    "Public browsing skips the initial probe but checks availability before retrying a failed read");
  await assert.rejects(getPublicReport("report-id"), { code: "INVALID_RESPONSE" });
  await assert.rejects(register({ fullName: "Test Account", email: "test@ui.edu.ng", password: "fixture password" }), { code: "API_UNAVAILABLE" });
  await backend.ensure();
  assert.equal(writes, 1);
});
