import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import bcrypt from "bcryptjs";
import { configureTestDatabase, connectTestDatabase } from "../server/tests/support/test-database.ts";
import { startWebServer } from "./support/web-server.mjs";
import { authenticator } from "./support/authenticator.mjs";

const direct = process.env.CAMPUSFIND_TEST_DIRECT === "true";
test(`Owner enrolment, student appeals and staff access using ${direct ? "direct localhost" : "the Next proxy"}`, { timeout: 360_000 }, async t => {
  const database = configureTestDatabase();
  const { chromium } = await import("playwright");
  const api = createServer();
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => { api.close(); api.closeAllConnections(); });
  const origin = "http://127.0.0.1:" + api.address().port;
  const web = await startWebServer(t, {
    NEXT_PUBLIC_API_BASE_URL: direct ? origin + "/api" : "/api", API_PROXY_TARGET: direct ? "" : origin, NEXT_PUBLIC_DEMO_MODE: "false",
  });
  const { env } = await import("../server/src/config/env.ts");
  const { createApp } = await import("../server/src/app.ts");
  const { User } = await import("../server/src/models/user.ts");
  const { University } = await import("../server/src/models/university.ts");
  const db = await connectTestDatabase();
  assert.equal(db.name, database);
  t.after(async () => {
    if (db.name === database) await db.dropDatabase();
    await mongoose.disconnect();
  });
  const campus = await University.create({ name: env.CAMPUS_NAME, shortName: "UI", emailDomain: "ui.edu.ng" });
  const password = "Isolated browser account";
  const user = await User.create({
    university: campus._id, fullName: "Test Owner", email: "owner-test@ui.edu.ng", matricNumber: "TEMP456",
    passwordHash: await bcrypt.hash(password, 4), verified: true,
  });
  const staff = "staff-test@ui.edu.ng";
  const student = await User.create({
    university: campus._id, fullName: "Student Fixture", email: "student-test@ui.edu.ng", matricNumber: "TEMP789",
    passwordHash: await bcrypt.hash(password, 4), verified: true,
  });
  Object.assign(env, {
    STAFF_OWNER_ID: user.id, CAMPUS_STAFF_EMAILS: staff, FEATURE_STAFF_ACCESS: true, FEATURE_STUDENT_REVIEW: true,
    STAFF_MFA_KEY: randomBytes(32).toString("base64url"), CLIENT_ORIGIN: web, API_PUBLIC_URL: origin,
    SMTP_HOST: "smtp.test.invalid", EMAIL_FROM: "test@test.invalid",
  });
  let invitation;
  t.mock.method(nodemailer, "createTransport", () => ({
    sendMail: async ({ text, to }) => { if (to === user.email) invitation = text.match(/\b[a-f\d]{24}\b/)[0]; },
    close() {},
  }));
  api.on("request", createApp());
  const warmup = await fetch(web + "/admin", { signal: AbortSignal.timeout(180_000) });
  assert.equal(warmup.status, 200);
  const html = await warmup.text();
  assert.match(html, /noindex/);
  assert.ok(!html.includes(user.email) && !html.includes(env.STAFF_MFA_KEY));
  const browser = await chromium.launch({ executablePath: process.env.CAMPUSFIND_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", colorScheme: direct ? "dark" : "light" });
  const errors = [];
  let guestRefreshes = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/auth/refresh") guestRefreshes++;
  });
  page.on("pageerror", issue => errors.push(issue.name));
  page.setDefaultTimeout(45_000);
  page.setDefaultNavigationTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem("campusfind_mobile_onboarding_v1", "seen"));
  const button = name => page.getByRole("button", { name, exact: true });
  const heading = name => page.getByRole("heading", { name, exact: true }).waitFor();
  const field = name => page.getByLabel(name, { exact: true });
  async function checkLayout() {
    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Staff overflow at " + width);
    }
  }
  await page.goto(web + "/admin", { waitUntil: "domcontentloaded" });
  await heading("Sign in to continue");
  assert.equal(guestRefreshes, 0);
  const signed = await page.request.post((direct ? origin : web) + "/api/auth/login", {
    headers: { origin: web, "X-CampusFind-Client": "1" }, data: { email: user.email, password },
  });
  assert.equal(signed.status(), 200);
  await page.reload({ waitUntil: "domcontentloaded" });
  await heading("Set up owner access");
  await field("Campus password").fill(password);
  await button("Email activation code").click();
  await heading("Accept your invitation");
  await field("Campus password").fill(password);
  await field("Invitation code").fill(invitation);
  await button("Continue").click();
  await heading("Connect an authenticator");
  await page.locator("summary").click();
  const key = await page.locator(".staff-box code").innerText();
  await checkLayout();
  await field("Authenticator code").fill(authenticator(key));
  await button("Confirm authenticator").click();
  await heading("Save your recovery codes");
  const codes = await page.locator(".staff-codes code").allTextContents();
  assert.equal(codes.length, 6);
  await button("I’ve saved my codes").click();
  await heading("Recovery overview");
  await heading("Delivery and match quality");
  await page.getByText("Confirmed share of reviewed matches").waitFor();
  await page.getByLabel("Reporting period").selectOption("30");
  await button("Refresh metrics").click();
  await page.getByText("Confirmed share of reviewed matches").waitFor();
  await page.getByText("Pending claims now").waitFor();
  await page.getByText("Failed matching jobs").waitFor();
  await button("Check report visibility").click();
  await page.getByText("Visible in Browse", { exact: true }).waitFor();
  await checkLayout();
  if (process.env.CAMPUSFIND_TEST_SCREENSHOTS) await page.screenshot({ path: process.env.CAMPUSFIND_TEST_SCREENSHOTS + "/overview.png" });
  await button("Students").click();
  await field("School email or matric number").fill(student.matricNumber);
  await button("Find student").click();
  await button("Suspend access").click();
  await page.getByLabel("Reason for suspension").selectOption("privacy");
  await page.getByLabel("Duration").selectOption("1");
  await button("Review decision").click();
  await checkLayout();
  await button("Confirm decision").click();
  await page.getByText("Access paused. All sessions ended.", { exact: true }).waitFor();

  const learner = await browser.newPage({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
  learner.on("pageerror", issue => errors.push(issue.name));
  const press = name => learner.getByRole("button", { name, exact: true }).filter({ visible: true }).first().click();
  await learner.addInitScript(() => localStorage.setItem("campusfind_mobile_onboarding_v1", "seen"));
  await learner.goto(web, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await press("Community");
  await press("Sign in to join");
  await press("Log in with school email");
  const emailInput = learner.getByLabel("School email", { exact: true });
  const passwordInput = learner.getByLabel("Password", { exact: true });
  await emailInput.fill(student.email);
  await passwordInput.fill(password);
  await press("Show password");
  assert.equal(await passwordInput.getAttribute("type"), "text");
  await press("Sign in");
  await learner.getByLabel("Reason for appeal", { exact: true }).selectOption("mistake");
  assert.equal(await passwordInput.getAttribute("type"), "password");
  assert.ok(await learner.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await press("Submit appeal");
  await learner.getByText(/Your appeal is awaiting review/).waitFor();
  assert.equal(await passwordInput.inputValue(), "");
  assert.equal((await learner.context().cookies()).filter(c => c.name.startsWith("campusfind_")).length, 0);

  await page.bringToFront();
  await button("Students").click();
  await button("Appeals").click();
  await page.getByText(/The decision was made in error/).waitFor();
  assert.equal(await button("Keep end date").count(), 0);
  await checkLayout();
  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.CAMPUSFIND_TEST_SCREENSHOTS) await page.screenshot({ path: process.env.CAMPUSFIND_TEST_SCREENSHOTS + "/students.png", fullPage: true });
  await button("Restore access").click();
  await button("Review decision").click();
  await button("Confirm decision").click();
  await page.getByText("Access restored.", { exact: true }).waitFor();
  await emailInput.fill(student.email);
  await passwordInput.fill(password);
  const fresh = learner.waitForResponse(res => new URL(res.url()).pathname === "/api/auth/me" && res.status() === 200);
  await press("Sign in");
  await fresh;
  await learner.close();

  await button("Staff and access").click();
  await button("Invite staff").click();
  await field("Institutional email").fill(staff);
  await button("Send invitation").click();
  const member = page.getByRole("button").filter({ hasText: staff });
  await member.waitFor();
  await checkLayout();
  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.CAMPUSFIND_TEST_SCREENSHOTS) await page.screenshot({ path: process.env.CAMPUSFIND_TEST_SCREENSHOTS + "/members.png", fullPage: true });
  await member.click();
  await button("Revoke access").click();
  await button("Cancel").click();
  await member.click();
  await button("Revoke access").click();
  await page.getByLabel("Reason").selectOption("correction");
  await button("Confirm revocation").click();
  await page.getByText("Access revoked.", { exact: true }).waitFor();
  await button("Access history").click();
  await page.getByText("Access revoked", { exact: true }).waitFor();
  await button("Overview").click();
  await page.getByRole("link", { name: "Open review centre" }).click();
  await page.getByText("Staff console", { exact: true }).waitFor({ timeout: 90_000 });
  await page.goto(web + "/admin", { waitUntil: "domcontentloaded" });
  await button("Lock workspace").click();
  await heading("Unlock staff access");
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  for (const secret of [invitation, key, ...codes, password]) assert.ok(!stored.includes(secret), "No staff secrets in browser storage");
  assert.deepEqual(errors, []);
});
