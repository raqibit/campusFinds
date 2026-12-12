import assert from "node:assert/strict";
import test from "node:test";

test("login and verification require the same account on the next cookie-only request", async t => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.invalid/api";
  const { login, verifyEmail } = await import("../../lib/api");
  const credentials = { email: "fixture@ui.edu.ng", password: "test-only-password" };
  let state = "missing";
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
});
