import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { startTestStorage } from "../server/tests/support/s3-fixture.ts";
import { configureTestDatabase, connectTestDatabase } from "../server/tests/support/test-database.ts";
import { startWebServer } from "./support/web-server.mjs";

const direct = process.env.CAMPUSFIND_TEST_DIRECT === "true";

test(
  `Direct wallet recovery using ${direct ? "direct localhost" : "the Next proxy"}, with separate accounts`,
  { timeout: 480_000 },
  async (t) => {
    const dbName = configureTestDatabase();
    const storage = await startTestStorage();
    t.after(storage.close);
    const { chromium } = await import("playwright");
    const api = createServer();
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    t.after(() => {
      api.close();
      api.closeAllConnections();
    });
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
    const campus = await University.create({
      name: "University of Ibadan",
      shortName: "UI",
      emailDomain: "ui.edu.ng",
      campuses: ["Main Campus"],
    });
    const password = "Test-only-password-2026";
    const user = await User.create({
      university: campus._id,
      email: "session-test@ui.edu.ng",
      fullName: "Sample Student",
      matricNumber: "TEST1234",
      verified: true,
      passwordHash: await bcrypt.hash(password, 4),
    });
    api.on("request", createApp());
    const browser = await chromium.launch({
      executablePath: process.env.CAMPUSFIND_CHROMIUM_PATH,
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 393, height: 852 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(90000);
    const client = await page.context().newCDPSession(page);
    await client.send("Network.enable");
    await client.send("Network.setCookieControls", {
      enableThirdPartyCookieRestriction: true,
      disableThirdPartyCookieMetadata: true,
      disableThirdPartyCookieHeuristics: true,
    });
    const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
    const status = (path, method) =>
      page
        .waitForResponse(
          (res) =>
            res.request().method() !== "OPTIONS" &&
            (!method || res.request().method() === method) &&
            new URL(res.url()).pathname === "/api/" + path,
        )
        .then((res) => res.status());
    await page.addInitScript(() => localStorage.setItem("campusfind_mobile_onboarding_v1", "seen"));
    await page.goto(web, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "No matching campus reports" }).waitFor({ timeout: 60_000 });

    await button("Community").click({ timeout: 45000 });
    await button("Sign in to join").click();
    await button("Log in with school email").click();
    await page.getByLabel("School email", { exact: true }).fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    const endpoints = ["auth/login", "auth/me", "chat-rooms"];
    const checks = Promise.all(endpoints.map((path) => status(path)));
    await button("Sign in").click();
    assert.deepEqual(
      await checks,
      endpoints.map(() => 200),
    );

    const { Report } = await import("../server/src/models/report.ts");
    const author = await User.create({
      university: campus._id,
      email: "poster@ui.edu.ng",
      fullName: "Test Poster",
      matricNumber: "TEST5678",
      verified: true,
      passwordHash: await bcrypt.hash(password, 4),
    });
    const { Notification } = await import("../server/src/models/notification.ts");
    const { Enquiry } = await import("../server/src/models/enquiry.ts");
    await Enquiry.createIndexes();
    const poster = await browser.newPage({ viewport: { width: 390, height: 852 }, reducedMotion: "reduce" });
    await poster.addInitScript(() => localStorage.setItem("campusfind_mobile_onboarding_v1", "seen"));
    const click = (tab, name) =>
      tab.getByRole("button", { name, exact: true }).filter({ visible: true }).first().click();
    const snapshot = async (tab, name) => {
      if (process.env.CAMPUSFIND_TEST_SCREENSHOTS) {
        await tab.evaluate(() => document.fonts.ready);
        await tab.screenshot({ path: process.env.CAMPUSFIND_TEST_SCREENSHOTS + "/after-" + name + ".png" });
      }
    };
    const open = async (tab, id) => {
      await tab.goto(web + "/?report=" + id, { waitUntil: "domcontentloaded" });
      await tab.getByRole("heading", { name: "Black wallet", exact: true }).first().waitFor();
    };
    const create = (type) =>
      Report.create({
        university: campus._id,
        reporter: author._id,
        type,
        title: "Black wallet",
        category: "Wallet",
        publicDescription: "Black wallet",
        privateDetails: "Two green stitches inside the left card slot",
        location: { label: "Kenneth Dike Library" },
        status: "open",
      });
    await page.getByText("Study", { exact: true }).waitFor();
    await snapshot(page, "community");
    const lost = await create("lost");
    await page.setViewportSize({ width: 320, height: 740 });
    await open(page, lost.id);
    await snapshot(page, "lost");
    await click(page, "I found this");
    await page.getByLabel("Message to poster").waitFor();
    await snapshot(page, "lost-action");
    assert.equal(await page.locator("video").count(), 0);
    await page.getByLabel("Message to poster").fill("I found a wallet. Can we verify it?");
    await page.getByLabel(/Private observation/).fill("Two green threads repair the left inside pocket");
    await click(page, "Send privately");
    await page.getByText(/Request sent/).waitFor();
    const thread = await Enquiry.findOne({ report: lost._id });
    assert.equal(
      await Notification.countDocuments({ user: author._id, actionPath: "/cases/direct/" + thread.id }),
      1,
    );
    assert.equal(await Report.countDocuments(), 1);
    assert.equal(await page.getByText(/green stitches/).count(), 0);
    await poster.goto(web, { waitUntil: "domcontentloaded" });
    await click(poster, "Community");
    await click(poster, "Sign in to join");
    await click(poster, "Log in with school email");
    await poster.getByLabel("School email", { exact: true }).fill(author.email);
    await poster.getByLabel("Password", { exact: true }).fill(password);
    await click(poster, "Sign in");
    await poster.getByRole("dialog").waitFor({ state: "hidden" });
    await poster.getByText("Study", { exact: true }).click();
    await poster.getByLabel("Write a message").fill("Revision meeting in the library?");
    await click(poster, "Send message");
    await poster.getByRole("log").getByText("Revision meeting in the library?", { exact: true }).waitFor();
    await page.goto(web, { waitUntil: "domcontentloaded" });
    await click(page, "Community");
    await page.getByLabel("1 unread").first().waitFor();
    await page.getByText("Study", { exact: true }).click();
    await page.getByRole("log").getByText("Revision meeting in the library?", { exact: true }).waitFor();
    await page.setViewportSize({ width: 1280, height: 820 });
    await snapshot(page, "room");
    await click(poster, "Go back");
    await click(poster, "Activity");
    await poster.getByRole("button", { name: /Black wallet.*Review request/ }).click();
    await poster.getByText("I found a wallet. Can we verify it?").waitFor();
    assert.equal(await poster.getByText(/green threads/).count(), 0);
    await snapshot(poster, "review");
    await click(poster, "Accept and reply");
    await poster.getByLabel("Write a message").fill("Yes, let us check with staff.");
    await click(poster, "Send message");
    await poster.getByText("Yes, let us check with staff.").waitFor();
    await page.setViewportSize({ width: 390, height: 810 });
    await open(page, lost.id);
    await click(page, "Continue chat");
    await page.getByText("Yes, let us check with staff.").waitFor();
    assert.equal(await Enquiry.countDocuments(), 1);
    const found = await create("found");
    await open(page, found.id);
    await snapshot(page, "found");
    await click(page, "This may be mine");
    await page.getByLabel("What would only the owner know?").waitFor();
    await snapshot(page, "found-action");
    for (const width of [320, 390, 412, 768, 1280]) {
      await page.setViewportSize({ width, height: 810 });
      assert.ok(
        await page
          .locator("main.mobile-page:visible")
          .last()
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
        "Form fits " + width,
      );
    }
    await page.getByLabel("What would only the owner know?").fill("Two green threads in the flap");
    await click(page, "Send for review");
    await page
      .getByText(/Claim submitted/)
      .first()
      .waitFor();
    await page.getByText("Waiting for campus review", { exact: true }).waitFor();
    await snapshot(page, "receipt");
    assert.equal(await Report.countDocuments({ reporter: user.id }), 0);
    assert.equal(await Report.countDocuments({ type: "found" }), 1);
    assert.equal(await Enquiry.countDocuments({ report: found.id }), 1);
  },
);
