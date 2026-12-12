import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { configureTestDatabase } from "../server/tests/support/test-database.ts";
import { startWebServer } from "./support/web-server.mjs";

test("Community keeps the same account through the Next proxy, refresh and logout", { timeout: 150_000 }, async t => {
  const dbName = configureTestDatabase();
  const { chromium } = await import("playwright");
  const api = createServer();
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => { api.close(); api.closeAllConnections(); });
  const web = await startWebServer(t, {
    NEXT_PUBLIC_API_BASE_URL: "/api",
    API_PROXY_TARGET: "http://127.0.0.1:" + api.address().port,
    NEXT_PUBLIC_DEMO_MODE: "false",
  });
  process.env.CLIENT_ORIGIN = web;
  process.env.AUTH_COOKIE_SAME_SITE = "lax";
  const { createApp } = await import("../server/src/app.ts");
  const { connectDatabase } = await import("../server/src/config/database.ts");
  const { University } = await import("../server/src/models/university.ts");
  const { User } = await import("../server/src/models/user.ts");
  const db = await connectDatabase();
  t.after(async () => {
    if (db.name === dbName) await db.dropDatabase();
    await mongoose.disconnect();
  });
  assert.equal(db.name, dbName);
  const campus = await University.create({ name: "University of Ibadan", shortName: "UI", emailDomain: "ui.edu.ng", campuses: ["Main Campus"] });
  const password = "Test-only-password-2026";
  const user = await User.create({ university: campus._id, email: "session-test@ui.edu.ng", fullName: "Sample Student",
    matricNumber: "TEST1234", verified: true, passwordHash: await bcrypt.hash(password, 4) });
  api.on("request", createApp());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 393, height: 852 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(12000);
  const client = await page.context().newCDPSession(page);
  await client.send("Network.enable");
  await client.send("Network.setCookieControls", {
    enableThirdPartyCookieRestriction: true, disableThirdPartyCookieMetadata: true, disableThirdPartyCookieHeuristics: true,
  });
  const button = name => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const status = path => page.waitForResponse(res => new URL(res.url()).pathname === "/api/" + path).then(res => res.status());
  await page.addInitScript(() => localStorage.setItem("campusfind_mobile_onboarding_v1", "seen"));
  await page.goto(web, { waitUntil: "domcontentloaded" });
  await button("Community").click({ timeout: 45000 });
  await button("Sign in to join").click();
  await button("Log in with school email").click();
  await page.getByLabel("School email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  const endpoints = ["auth/login", "auth/me", "forum/topics", "forum/threads", "statuses"];
  const checks = Promise.all(endpoints.map(status));
  await button("Sign in").click();
  assert.deepEqual(await checks, endpoints.map(() => 200));
  const hint = await page.evaluate(() => JSON.parse(localStorage.getItem("campusfind_session")));
  assert.deepEqual(hint, { user: { id: user.id } });
  const cookies = (await page.context().cookies()).filter(c => c.name.startsWith("campusfind_"));
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every(c => c.httpOnly && c.sameSite === "Lax"));
  const published = await page.evaluate(async () => {
    const body = JSON.stringify({ submissionId: crypto.randomUUID(), body: "Study group at the library" });
    const send = () => fetch("/api/statuses", {
      method: "POST", body, headers: { "Content-Type": "application/json", "X-CampusFind-Client": "1" },
    });
    const first = await send();
    const retry = await send();
    return [first.status, retry.status, (await first.json()).data?.id, (await retry.json()).data?.id];
  });
  assert.deepEqual(published.slice(0, 2), [201, 200]);
  assert.match(published[2], /^[a-f0-9]{24}$/);
  assert.equal(published[2], published[3]);
  const { CampusStatus } = await import("../server/src/models/campus-status.ts");
  const saved = await CampusStatus.find({ author: user._id }).lean();
  assert.equal(saved.length, 1);
  assert.equal(String(saved[0].university), campus.id);
  assert.ok(saved[0].expiresAt instanceof Date);
  await page.context().clearCookies({ name: "campusfind_access" });
  const refreshed = status("auth/refresh");
  await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await refreshed, 204);
  await button("Community").click();
  await button("New discussion").waitFor();
  await page.getByText("Study group at the library", { exact: true }).waitFor();
  const results = await page.evaluate(async () => {
    const me = () => fetch("/api/auth/me", { cache: "no-store" });
    const before = await (await me()).json();
    const out = await fetch("/api/auth/logout", { method: "POST", headers: { "X-CampusFind-Client": "1" } });
    return [before.data.user.id, out.ok, (await me()).status];
  });
  assert.deepEqual(results, [user.id, true, 401]);
});
