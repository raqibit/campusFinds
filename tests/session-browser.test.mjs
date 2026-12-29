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
import { installWalletCamera } from "./support/wallet-camera.mjs";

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
  await button("Chat").waitFor();
}

test(`Community and report uploads using ${direct ? "direct localhost" : "the Next proxy"}, refresh and logout`, { timeout: 300_000 }, async t => {
  process.env.FEATURE_AI_DESCRIPTIONS = "false";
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
  const endpoints = ["auth/login", "auth/me", "chat-rooms/campus-life/messages"];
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
  await button("Chat").waitFor();
  await page.getByRole("log").waitFor();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("campusfind_session"))), hint);
  for (const width of [320, 360, 375, 390, 414, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 852 });
    const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".app-scroll, .campus-tabs")]
      .filter(element => element.scrollWidth > element.clientWidth + 1)
      .map(element => [element.className, element.clientWidth, element.scrollWidth]));
    assert.deepEqual(overflow, [], `Community overflows at ${width}px`);
  }
  await page.setViewportSize({ width: 393, height: 852 });
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#4683cf" } }).png().toBuffer();
  const quick = page.getByRole("textbox", { name: "Write a message" });
  await quick.fill("  ");
  assert.ok(await button("Send message").isDisabled());
  const message = "Does anyone know the library hours today?";
  await quick.fill(message);
  const sent = status("chat-rooms/campus-life/messages", "POST");
  await button("Send message").click();
  assert.equal(await sent, 201);
  await page.getByRole("log").getByText(message, { exact: true }).waitFor();
  await button("Status").click();
  await page.getByText("Study group at the library", { exact: true }).waitFor();
  await button("Chat").click();
  await page.getByRole("log").getByText(message, { exact: true }).waitFor();
  assert.equal(await page.getByRole("log").getByText(message, { exact: true }).count(), 1);
  await button("Status").click();
  await button("Add status").click();
  const statusPhoto = page.getByAltText("Selected status photo");
  await page.getByLabel("Add a photo", { exact: true }).setInputFiles({ name: "blue.png", mimeType: "image/png", buffer: png });
  await statusPhoto.evaluate(img => img.decode());
  await page.route("**/api/uploads", route => route.fulfill({ status: 413, body: "Payload too large",
    headers: { "Access-Control-Allow-Origin": new URL(web).origin, "Access-Control-Allow-Credentials": "true" } }), { times: 1 });
  await button("Post status").click();
  await page.getByText(/upload was too large/).waitFor();
  await statusPhoto.evaluate(img => img.decode());
  const post = status("statuses", "POST");
  await button("Post status").click();
  assert.equal(await post, 201);
  const statusImage = page.locator(".status-card img").first();
  await statusImage.scrollIntoViewIfNeeded();
  await statusImage.evaluate(img => img.decode());
  const forum = Promise.all(["forum/topics", "forum/threads"].map(path => status(path)));
  await button("Posts").click();
  assert.deepEqual(await forum, [200, 200]);
  await button("New post").click();
  assert.equal(await page.locator(".forum-compose-card input").count(), 0);
  const postBody = "Open today?";
  await page.locator(".forum-compose-card textarea").fill(postBody);
  await button("Publish post").click();
  await page.locator(".forum-original-post").getByText(postBody, { exact: true }).waitFor();
  const reply = "I will check with the desk today.";
  await page.locator("#forum-reply").fill(reply);
  await button("Reply").click();
  await page.locator(".forum-reply-card").getByText(reply).waitFor();
  await button("Back to posts").click();
  await page.getByText(postBody, { exact: true }).first().waitFor();
  const people = status("profiles");
  await button("People").click();
  assert.equal(await people, 200);
  const restored = status("auth/me");
  await page.goto(web + "/?post=found", { waitUntil: "domcontentloaded" });
  assert.equal(await restored, 200);
  const item = "Blue library bag";
  const evidence = "A concealed interior label";
  const requests = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/uploads") requests.push(request);
  });
  await button("Open camera").click();
  await button("Take photo").click();
  await button("Use photo").waitFor();
  const large = Buffer.concat([png, Buffer.alloc(8 * 1024 * 1024)]);
  await page.getByLabel("Choose from gallery").setInputFiles({ name: "bag.png", mimeType: "image/png", buffer: large });
  const galleryPreview = page.getByAltText("Found item photo 2", { exact: true });
  assert.equal(await galleryPreview.evaluate(async img => { await img.decode(); return img.naturalWidth; }), 32);
  await button("Make cover").click();
  await page.getByAltText("Found item photo 1", { exact: true }).evaluate(img => img.decode());
  await button("Show photo 2").click();
  await button("Make cover").click();
  if (process.env.CAMPUSFIND_TEST_SCREENSHOTS) {
    await page.screenshot({ path: process.env.CAMPUSFIND_TEST_SCREENSHOTS + "/photos.png" });
  }
  await button("Use photos").click();
  await page.getByLabel("Item name", { exact: true }).fill(item);
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("Bag");
  await page.getByLabel("Found at", { exact: true }).fill("Kenneth Dike Library");
  assert.equal(await page.getByLabel("Date", { exact: true }).inputValue(),
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Lagos" }).format());
  await page.getByLabel("Public description").fill("Blue canvas bag with a long strap.");
  await page.getByText("Private clue (optional)", { exact: true }).click();
  await page.getByLabel(/Private identifying detail/).fill(evidence);
  const assistant = page.getByRole("region", { name: "Description assistance" });
  const draftBefore = await page.getByLabel("Public description").inputValue();
  const suggestionRequest = page.waitForRequest(req => new URL(req.url()).pathname === "/api/reports/assist-description");
  await button("Suggest description").click();
  const sentFacts = (await suggestionRequest).postDataJSON();
  assert.equal(Object.hasOwn(sentFacts, "privateDetails"), false);
  assert.equal(JSON.stringify(sentFacts).includes(evidence), false);
  await assistant.getByText("Suggested template", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Public description").inputValue(), draftBefore);
  await button("Discard").click();
  assert.equal(await page.getByLabel("Public description").inputValue(), draftBefore);
  await button("Suggest description").click();
  await button("Use suggestion").click();
  assert.match(await page.getByLabel("Public description").inputValue(), /Blue library bag was found/);
  await button("Review report").click();
  await page.getByLabel("Public preview").waitFor();
  assert.equal(await page.getByText(evidence).count(), 0);
  assert.equal(requests.length, 0, "No media leaves the device before publishing");
  const duplicateCheck = "**/api/reports/check-duplicates";
  await page.route(duplicateCheck, route => {
    if (route.request().method() !== "POST") return route.continue();
    assert.deepEqual(route.request().postDataJSON(), { type: "found", category: "Bag", title: item });
    return route.fulfill({ json: { data: [{ id: "012345678901234567890123", title: item, location: "Library" }] } });
  });
  await button("Publish report").click();
  await button("Update this report").waitFor();
  assert.equal(requests.length, 0, "Duplicate warning must precede upload");
  await page.unroute(duplicateCheck);
  let uploads = 0;
  await page.route("**/api/uploads", route => {
    if (route.request().method() === "POST" && ++uploads === 2) return route.abort("failed");
    return route.continue();
  });
  await button("Report another item").click();
  await page.getByText(/resume from photo 2/).waitFor();
  assert.equal(requests.length, 2);
  requests.pop(); // The intercepted request did not reach storage.
  await page.unroute("**/api/uploads");
  const submitted = Promise.all([status("uploads", "POST"), status("reports", "POST")]);
  await button("Report another item").click();
  assert.deepEqual(await submitted, [201, 201]);
  assert.equal(requests.length, 2);
  await page.getByRole("heading", { name: item, exact: true }).first().waitFor();
  const results = await page.evaluate(async base => {
    const me = () => fetch(base + "/auth/me", { cache: "no-store", credentials: "include" });
    const before = await (await me()).json();
    const out = await fetch(base + "/auth/logout", { method: "POST", credentials: "include", headers: { "X-CampusFind-Client": "1" } });
    return [before.data.user.id, out.ok, (await me()).status];
  }, apiBase);
  assert.deepEqual(results, [user.id, true, 401]);
  const [feed] = await Promise.all([
    page.waitForResponse(res => res.request().method() === "GET" && new URL(res.url()).pathname === "/api/reports", { timeout: 90_000 }),
    page.goto(web, { waitUntil: "domcontentloaded" }),
  ]);
  const card = page.locator(".browse-card").filter({ hasText: item });
  await card.waitFor();
  const publicFeed = await feed.json();
  assert.equal(publicFeed.meta.total, 1);
  assert.deepEqual(publicFeed.data[0].photoKinds, ["actual", "actual"]);
  assert.equal(JSON.stringify(publicFeed).includes(evidence), false);
  const image = card.locator('img[src*="/uploads/public"]');
  await image.scrollIntoViewIfNeeded();
  assert.ok(await image.evaluate(async element => { await element.decode(); return element.naturalWidth; }) > 32);

  // A guest can capture before signing in. A private ID image stays out of storage.
  await button("Post an item").click();
  await page.getByRole("button", { name: /I found an item/ }).click();
  await button("Take photo").click();
  await button("Use photo").click();
  await page.getByLabel("Found at", { exact: true }).fill("Kenneth Dike Library");
  await page.getByLabel("Item name", { exact: true }).fill("Blue card sleeve");
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("Identity card");
  await page.getByLabel("Public description").fill("A blue sleeve with a clear front.");
  await page.getByText("Private clue (optional)", { exact: true }).click();
  await page.getByLabel(/Private identifying detail/).fill("A concealed mark on the inside.");
  await button("Review report").click();
  await button("Sign in to publish").click();
  await button("Log in with school email").click();
  await page.getByLabel("School email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await button("Sign in").click();
  await button("Publish report").waitFor();
  assert.equal(await page.getByLabel(/I covered all/).isChecked(), false);
  assert.equal(await page.getByLabel("Public preview").locator("img").count(), 0);
  const publishedId = status("reports", "POST");
  await button("Publish report").click();
  assert.equal(await publishedId, 201);
  await page.getByRole("heading", { name: "Blue card sleeve" }).first().waitFor();
  assert.equal(requests.length, 2, "Excluded photos must never be uploaded");
  assert.equal(await page.evaluate(() => localStorage.getItem("campusfind.report-draft.v1.guest.found")), null);

  // A successful post opens its detail page, which hides the mobile tab bar.
  const signedIn = status("auth/me");
  await page.goto(web, { waitUntil: "domcontentloaded" });
  assert.equal(await signedIn, 200);
  await installWalletCamera(page);
  await button("Post an item").click();
  const start = performance.now();
  await page.getByRole("button", { name: /I found an item/ }).click();
  await button("Take photo").click();
  const picture = page.getByAltText("Found item photo 1", { exact: true });
  assert.deepEqual(await picture.evaluate(async img => {
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  }), [Math.round(1440 * 393 / 852), 1440], "The saved photo matches the visible portrait crop");
  await button("Use photo").click();
  await button("Undo suggested details").waitFor();
  assert.equal(await page.getByLabel("Item name", { exact: true }).inputValue(), "Black wallet");
  assert.equal(await page.getByRole("combobox", { name: "Category", exact: true }).inputValue(), "Wallet");
  await button("Use my location").click();
  await button("Kenneth Dike Library").click();
  assert.equal(await page.getByLabel(/Private identifying detail/).isVisible(), false);
  await button("Review report").click();
  assert.equal(requests.length, 2);
  const creation = page.waitForResponse(res => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/reports");
  await button("Publish report").click();
  const result = await creation;
  assert.equal(result.status(), 201);
  const foundData = (await result.json()).data;
  const data = result.request().postDataJSON();
  assert.equal(data.location.label, "Kenneth Dike Library");
  assert.equal(data.location.latitude, undefined);
  assert.equal(data.location.longitude, undefined);
  assert.equal(data.attributes.colour, "Black");
  assert.equal(Object.hasOwn(data, "privateDetails"), false);
  assert.equal(requests.length, 3);
  await page.getByRole("heading", { name: "Black wallet", exact: true }).first().waitFor();
  t.diagnostic("Simulated wallet capture through publish on loopback took " + Math.round(performance.now() - start) + " ms");

  // The gallery-only flow must keep reference labels attached to their files after reordering.
  const restoredAgain = status("auth/me");
  await page.goto(web, { waitUntil: "domcontentloaded" });
  assert.equal(await restoredAgain, 200);
  await button("Post an item").click();
  await page.getByRole("button", { name: /I lost an item/ }).click();
  await page.getByRole("button", { name: "Take photo", exact: true }).waitFor();
  const side = await sharp(png).resize(60, 60).jpeg().toBuffer();
  await page.getByLabel("Add item photos").setInputFiles([
    { name: "front.png", mimeType: "image/png", buffer: png },
    { name: "side.jpg", mimeType: "image/jpeg", buffer: side },
  ]);
  await button("A similar item").click();
  await button("Show photo 2").click();
  await button("My actual item").click();
  await button("Make cover").click();
  await page.route("**/api/reports/assist-photo", async route => {
    const payload = route.request().postDataJSON();
    assert.equal(payload.consent, true);
    assert.equal(payload.type, "lost");
    assert.match(payload.image, /^data:image\/jpeg;base64,/);
    await route.fulfill({ json: { data: { title: "Blue laptop charger", category: "Electronics", colour: "Blue", description: "Blue charger with a short cable." } } });
  });
  await button("Confirm and suggest with AI").click();
  await page.getByText("AI details added. Check them before publishing.", { exact: true }).waitFor();
  await page.unroute("**/api/reports/assist-photo");
  await button("Continue").click();
  assert.equal(await page.getByRole("combobox", { name: "Category", exact: true }).inputValue(), "Electronics");
  assert.equal(await page.getByLabel("Item name", { exact: true }).inputValue(), "Blue laptop charger");
  const lostTitle = "Sky blue laptop charger";
  await page.getByLabel("Item name", { exact: true }).fill(lostTitle);
  assert.equal(await page.getByLabel(/Visible details/).inputValue(), "Blue charger with a short cable.");
  await page.getByLabel(/Visible details/).fill("Blue charger with a short braided cable.");
  await page.getByLabel("Colour (optional)").fill("Sky blue");
  assert.equal(await page.getByLabel(/Visible details/).inputValue(), "Blue charger with a short braided cable.");
  await page.getByLabel("Last seen at", { exact: true }).fill("Independence Hall");
  await page.getByLabel("Last-seen date").fill("2026-01-01");
  await button("Review lost report").click();
  const cover = page.getByAltText("Photo 1 of " + lostTitle);
  assert.equal(await cover.evaluate(async img => { await img.decode(); return img.naturalWidth; }), 60);
  const lostPost = page.waitForResponse(res => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/reports");
  await button("Publish lost report").click();
  const lostResult = await lostPost;
  assert.equal(lostResult.status(), 201);
  assert.equal(lostResult.request().postDataJSON().publicDescription, "Blue charger with a short braided cable.");
  assert.deepEqual(lostResult.request().postDataJSON().photoKinds, ["actual", "reference"]);
  await page.getByRole("heading", { name: "Lost report published" }).waitFor();
  await button("View my report").click();
  await page.getByRole("heading", { name: lostTitle, exact: true }).first().waitFor();
  const publicCover = page.locator('.detail-page img[src*="/uploads/public"]').first();
  assert.equal(await publicCover.evaluate(async img => { await img.decode(); return img.naturalWidth; }), 60);

  // A second campus member claims the found item directly; no public loss is created.
  const claimant = await User.create({ university: campus._id, email: "claimant-test@ui.edu.ng", fullName: "Claim Test Student",
    matricNumber: "TEST4567", verified: true, passwordHash: await bcrypt.hash(password, 4) });
  const second = await browser.newPage({ viewport: { width: 360, height: 740 }, reducedMotion: "reduce" });
  t.after(() => second.close());
  const click = name => second.getByRole("button", { name, exact: true }).filter({ visible: true }).first().click();
  await second.addInitScript(() => localStorage.setItem("campusfind_mobile_onboarding_v1", "seen"));
  await second.goto(web, { waitUntil: "domcontentloaded" });
  await click("Community");
  await click("Sign in to join");
  await click("Log in with school email");
  await second.getByLabel("School email", { exact: true }).fill(claimant.email);
  await second.getByLabel("Password", { exact: true }).fill(password);
  await click("Sign in");
  await second.getByRole("button", { name: "Chat", exact: true }).waitFor();
  await second.goto(web + "/?report=" + foundData._id, { waitUntil: "domcontentloaded" });
  await second.getByRole("heading", { name: "Black wallet", exact: true }).first().waitFor();
  await click("This may be mine");
  await click("Claim this item");
  await second.getByLabel("Private identifying detail").fill("Small tear inside the wallet lining.");
  await second.getByRole("checkbox", { name: /I confirm that this item belongs/ }).check();
  await click("Submit claim");
  await second.getByRole("heading", { name: "Your claim is submitted." }).waitFor();
  await click("Message finder");
  await second.getByRole("textbox", { name: "Write a message" }).fill("Can we compare the identifying details?");
  await click("Send message");
  await second.getByText("Can we compare the identifying details?", { exact: true }).waitFor();
  const { Report } = await import("../server/src/models/report.ts");
  assert.equal(await Report.countDocuments({ reporter: claimant._id, privateClaimFor: null }), 0);
  await page.goto(web + "/?report=" + foundData._id, { waitUntil: "domcontentloaded" });
  await page.getByText("Negotiating · 1 claim", { exact: true }).waitFor();
});
