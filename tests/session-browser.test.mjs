import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import sharp from "sharp";
import { startTestStorage } from "../server/tests/support/s3-fixture.ts";
import { configureTestDatabase, connectTestDatabase } from "../server/tests/support/test-database.ts";
import { startWebServer } from "./support/web-server.mjs";

const direct = process.env.CAMPUSFIND_TEST_DIRECT === "true";

async function registerRegularStudent(t, browser, web) {
  const { env } = await import("../server/src/config/env.ts");
  const { default: nodemailer } = await import("nodemailer");
  const original = { SMTP_HOST: env.SMTP_HOST, EMAIL_FROM: env.EMAIL_FROM };
  t.after(() => Object.assign(env, original));
  const address = "name.surname@stu.ui.edu.ng";
  let code;
  t.mock.method(nodemailer, "createTransport", () => ({
    async sendMail(message) {
      assert.equal(message.to, address);
      code = message.text.match(/\b\d{6}\b/)?.[0];
    },
    close() {},
  }));
  Object.assign(env, { SMTP_HOST: "smtp.fixture.invalid", EMAIL_FROM: "mail@fixture.invalid" });
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, reducedMotion: "reduce" });
  t.after(() => page.close());
  const button = name => page.getByRole("button", { name, exact: true });
  await page.addInitScript(() => localStorage.setItem("campusfind_mobile_onboarding_v1", "seen"));
  await page.goto(web, { waitUntil: "domcontentloaded" });
  await button("Community").click();
  await button("Sign in to join").click();
  await button("Sign up for a campus account").click();
  await page.getByLabel("Full name").fill("Regular Student");
  const email = page.getByLabel("School email", { exact: true });
  const matric = page.getByLabel("Matric or staff number");
  assert.equal(await email.getAttribute("placeholder"), "name@stu.ui.edu.ng");
  await email.fill("E123456.surname@dlc.ui.edu.ng");
  await matric.waitFor({ state: "detached" });
  await email.fill(address.toUpperCase());
  assert.equal(await matric.evaluate(input => input.required), true);
  await matric.fill("219888");
  await page.getByLabel("Password", { exact: true }).fill("Registration test only");
  await button("Create account").click();
  await page.getByText(address, { exact: true }).waitFor();
  assert.ok(code, "The mocked email transport received a verification code");
  await page.getByLabel("Verification code").fill(code);
  const session = page.waitForResponse(res => new URL(res.url()).pathname === "/api/auth/me" && res.status() === 200);
  await button("Verify email").click();
  const { user } = (await (await session).json()).data;
  assert.equal(user.email, address);
  assert.equal(user.studentType, "regular");
  assert.equal(user.matricNumber, "219888");
  await button("New discussion").waitFor();
}

test(`Community and report uploads using ${direct ? "direct localhost" : "the Next proxy"}, refresh and logout`, { timeout: 300_000 }, async t => {
  const dbName = configureTestDatabase();
  const storage = await startTestStorage();
  t.after(storage.close);
  const { chromium } = await import("playwright");
  const api = createServer();
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => { api.close(); api.closeAllConnections(); });
  const origin = "http://127.0.0.1:" + api.address().port;
  const apiBase = direct ? origin + "/api" : "/api";
  const web = await startWebServer(t, {
    NEXT_PUBLIC_API_BASE_URL: apiBase,
    API_PROXY_TARGET: direct ? "" : origin,
    NEXT_PUBLIC_DEMO_MODE: "false",
  });
  process.env.CLIENT_ORIGIN = web;
  process.env.API_PUBLIC_URL = origin;
  process.env.AUTH_COOKIE_SAME_SITE = "lax";
  const { createApp } = await import("../server/src/app.ts");
  const { University } = await import("../server/src/models/university.ts");
  const { User } = await import("../server/src/models/user.ts");
  const db = await connectTestDatabase();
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
  const browser = await chromium.launch({ executablePath: process.env.CAMPUSFIND_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 393, height: 852 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(90000);
  const client = await page.context().newCDPSession(page);
  await client.send("Network.enable");
  await client.send("Network.setCookieControls", {
    enableThirdPartyCookieRestriction: true, disableThirdPartyCookieMetadata: true, disableThirdPartyCookieHeuristics: true,
  });
  const button = name => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const status = (path, method) => page.waitForResponse(res => res.request().method() !== "OPTIONS"
    && (!method || res.request().method() === method) && new URL(res.url()).pathname === "/api/" + path).then(res => res.status());
  await page.addInitScript(() => localStorage.setItem("campusfind_mobile_onboarding_v1", "seen"));
  await page.goto(web, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "No matching campus reports" }).waitFor({ timeout: 60_000 });
  await t.test("a regular UI student can register and verify a stu.ui.edu.ng address", subtest =>
    registerRegularStudent(subtest, browser, web));
  await button("Community").click({ timeout: 45000 });
  await button("Sign in to join").click();
  await button("Log in with school email").click();
  await page.getByLabel("School email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  const endpoints = ["auth/login", "auth/me", "forum/topics", "forum/threads", "statuses"];
  const checks = Promise.all(endpoints.map(path => status(path)));
  await button("Sign in").click();
  assert.deepEqual(await checks, endpoints.map(() => 200));
  const hint = await page.evaluate(() => JSON.parse(localStorage.getItem("campusfind_session")));
  assert.deepEqual(hint, { user: { id: user.id } });
  const cookies = (await page.context().cookies()).filter(c => c.name.startsWith("campusfind_"));
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every(c => c.httpOnly && c.sameSite === "Lax"));
  const published = await page.evaluate(async base => {
    const body = JSON.stringify({ submissionId: crypto.randomUUID(), body: "Study group at the library" });
    const send = () => fetch(base + "/statuses", {
      method: "POST", credentials: "include", body, headers: { "Content-Type": "application/json", "X-CampusFind-Client": "1" },
    });
    const first = await send();
    const retry = await send();
    return [first.status, retry.status, (await first.json()).data?.id, (await retry.json()).data?.id];
  }, apiBase);
  assert.deepEqual(published.slice(0, 2), [201, 200]);
  assert.match(published[2], /^[a-f0-9]{24}$/);
  assert.equal(published[2], published[3]);
  const { CampusStatus } = await import("../server/src/models/campus-status.ts");
  const saved = await CampusStatus.find({ author: user._id }).lean();
  assert.equal(saved.length, 1);
  assert.equal(String(saved[0].university), campus.id);
  assert.ok(saved[0].expiresAt instanceof Date);
  await page.evaluate(() => localStorage.removeItem("campusfind_session"));
  await page.context().clearCookies({ name: "campusfind_access" });
  const refreshed = status("auth/refresh");
  await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await refreshed, 204);
  await button("Community").click();
  await button("New discussion").waitFor();
  await page.getByText("Study group at the library", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("campusfind_session"))), hint);
  for (const width of [320, 360, 375, 390, 414, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 852 });
    const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".app-scroll, .community-views")]
      .filter(element => element.scrollWidth > element.clientWidth + 1)
      .map(element => [element.className, element.clientWidth, element.scrollWidth]));
    assert.deepEqual(overflow, [], `Community overflows at ${width}px`);
  }
  await page.setViewportSize({ width: 393, height: 852 });
  await button("New discussion").click();
  await page.locator("#forum-compose-topic").selectOption("fun-and-interests");
  const title = "Library collection desk";
  await page.locator(".forum-compose-card input").fill(title);
  await page.locator(".forum-compose-card textarea").fill("What time does collection start at the library?");
  await button("Post discussion").click();
  await page.getByRole("heading", { name: title, exact: true }).waitFor();
  const reply = "I will check with the desk today.";
  await page.locator("#forum-reply").fill(reply);
  await button("Reply").click();
  await page.locator(".forum-reply-card").getByText(reply).waitFor();
  await button("Back to discussions").click();
  await page.getByText(title, { exact: true }).first().waitFor();
  const people = status("profiles");
  await button("People").click();
  assert.equal(await people, 200);
  const restored = status("auth/me");
  await page.goto(web + "/?post=found", { waitUntil: "domcontentloaded" });
  assert.equal(await restored, 200);
  const item = "Blue library bag";
  const evidence = "A concealed interior label";
  await page.getByLabel("Item name", { exact: true }).fill(item);
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("Bag");
  await page.getByLabel("Found at", { exact: true }).fill("Kenneth Dike Library");
  await page.getByLabel("Date", { exact: true }).fill(new Date().toISOString().slice(0, 10));
  await page.getByLabel("Public description").fill("Blue canvas bag with a long strap.");
  await page.getByLabel(/Private identifying detail/).fill(evidence);
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#4683cf" } }).png().toBuffer();
  await page.locator('.mobile-upload input[type="file"]').setInputFiles({ name: "bag.png", mimeType: "image/png", buffer: png });
  await button("Continue").click();
  const submitted = Promise.all([status("uploads", "POST"), status("reports", "POST")]);
  await button("Publish report").click();
  assert.deepEqual(await submitted, [201, 201]);
  await page.getByRole("heading", { name: item, exact: true }).first().waitFor();
  const results = await page.evaluate(async base => {
    const me = () => fetch(base + "/auth/me", { cache: "no-store", credentials: "include" });
    const before = await (await me()).json();
    const out = await fetch(base + "/auth/logout", { method: "POST", credentials: "include", headers: { "X-CampusFind-Client": "1" } });
    return [before.data.user.id, out.ok, (await me()).status];
  }, apiBase);
  assert.deepEqual(results, [user.id, true, 401]);
  const feed = page.waitForResponse(res => res.request().method() === "GET" && new URL(res.url()).pathname === "/api/reports");
  await page.goto(web, { waitUntil: "domcontentloaded" });
  const card = page.locator(".browse-card").filter({ hasText: item });
  await card.waitFor();
  const publicFeed = await (await feed).json();
  assert.equal(publicFeed.meta.total, 1);
  assert.equal(JSON.stringify(publicFeed).includes(evidence), false);
  const image = card.locator('img[src*="/uploads/public"]');
  await image.scrollIntoViewIfNeeded();
  assert.equal(await image.evaluate(async element => { await element.decode(); return element.naturalWidth; }), 32);
});
