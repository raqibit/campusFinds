import assert from "node:assert/strict";
import test from "node:test";

test("login and verification require the same account on the next cookie-only request", async t => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.invalid/api";
  const { login, verifyEmail } = await import("../../lib/api");
  const credentials = { email: "fixture@ui.edu.ng", password: "test-only-password" };
  let state = "missing";
  let refreshes = 0;
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    assert.equal(options.credentials, "include");
    assert.equal(options.cache, "no-store");
    assert.equal(new Headers(options.headers).has("Authorization"), false);
    const path = new URL(input).pathname;
    if (path === "/api/auth/login" || path === "/api/auth/verify-email") {
      writes.push(path);
      return Response.json({ data: { user: { id: "expected" } } });
    }
    if (path === "/api/auth/refresh") refreshes++;
    if (path === "/api/auth/refresh" || state === "missing") {
      return Response.json({ error: { code: "AUTH_REQUIRED" } }, { status: 401 });
    }
    assert.equal(path, "/api/auth/me");
    return Response.json({ data: { user: { id: state, fullName: "Confirmed" } } });
  });
  await assert.rejects(login(credentials), { code: "SESSION_UNCONFIRMED" });
  await assert.rejects(verifyEmail({ email: credentials.email, code: "000000" }), { code: "SESSION_UNCONFIRMED" });
  state = "different";
  await assert.rejects(login(credentials), { code: "SESSION_MISMATCH" });
  state = "expected";
  assert.equal((await login(credentials)).user.fullName, "Confirmed");
  assert.deepEqual(writes, ["/api/auth/login", "/api/auth/verify-email", "/api/auth/login", "/api/auth/login"]);
  assert.equal(refreshes, 0, "An older refresh cookie cannot confirm a new account.");
});

test("concurrent reads share rotation and expired writes require explicit resubmission", async t => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.invalid/api";
  const { getAccountActivity, updateProfileName, restoreSession } = await import("../../lib/api");
  let refreshes = 0;
  let mutations = 0;
  let state = "guest";
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    const path = new URL(input).pathname;
    if (path === "/api/auth/refresh") {
      refreshes++;
      await new Promise(resolve => setTimeout(resolve, 10));
      state = "ready";
      return new Response(null, { status: 204 });
    }
    if (options.method === "PATCH") mutations++;
    if (state === "guest") return new Response(null, { status: 204 });
    if (state === "forbidden") return Response.json({ error: { code: "NOT_ALLOWED" } }, { status: 403 });
    if (state === "expired") return Response.json({ error: { code: "INVALID_TOKEN" } }, { status: 401 });
    return Response.json({ data: { reports: 2, claims: 1, returns: 0 } });
  });
  assert.equal(await restoreSession(new AbortController().signal), null);
  state = "forbidden";
  await assert.rejects(getAccountActivity(""), { status: 403 });
  assert.equal(refreshes, 0);
  state = "expired";
  const results = await Promise.all([getAccountActivity(""), getAccountActivity(""), getAccountActivity("")]);
  assert.deepEqual(results.map(result => result.reports), [2, 2, 2]);
  assert.equal(refreshes, 1);
  state = "expired";
  await assert.rejects(updateProfileName("", "Student Name"), { code: "SESSION_REFRESHED" });
  assert.equal(refreshes, 2);
  assert.equal(mutations, 1);
});
