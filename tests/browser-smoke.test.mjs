import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { startWebServer } from "./support/web-server.mjs";
import { installWalletCamera } from "./support/wallet-camera.mjs";

const charger = {
  _id: "1".repeat(24), type: "lost", isSample: true, title: "USB-C laptop charger",
  category: "Electronics", status: "open", location: { label: "Faculty of Science" },
  happenedAt: "2026-12-12T18:00:00Z", imageUrls: [],
  publicDescription: "A black 65-watt charger and a braided USB-C cable were left near a lecture-room socket.",
};
const wallet = {
  ...charger, _id: "2".repeat(24), type: "found", isSample: false, title: "Black leather wallet",
  category: "Wallet", status: "matched", imageUrls: ["/campusfind-wallet.png", "/report-categories/wallet.webp"],
  photoKinds: ["reference", "actual"], publicDescription: "Black wallet with a zip pocket. ".repeat(12),
};

async function checkEditor(page, web, engine) {
  const button = name => page.getByRole("button", { name, exact: true });
  await page.goto(web + "/?post=found", { waitUntil: "domcontentloaded" });
  const buffer = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 600;
    canvas.height = 400;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#a6d4ee";
    ctx.fillRect(0, 0, 600, 400);
    ctx.fillStyle = "white";
    ctx.fillRect(130, 94, 340, 212);
    ctx.fillStyle = "#203049";
    ctx.font = "bold 32px sans-serif";
    ctx.fillText("Test card", 156, 144);
    ctx.fillText("Private ID", 223, 218);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  });
  await page.getByLabel("Choose from gallery").setInputFiles({ name: "card.jpg", mimeType: "image/jpeg", buffer: Buffer.from(buffer, "base64") });
  const photo = page.getByAltText("Found item photo 1", { exact: true });
  await photo.evaluate(img => img.decode());
  await photo.click();
  const editor = page.getByRole("dialog", { name: "Edit photo" });
  const view = editor.locator("canvas");
  await button("Rotate clockwise").click();
  await button("Discard edits").click();
  assert.equal(await photo.evaluate(async img => { await img.decode(); return img.naturalWidth; }), 600);
  await button("Edit photo").click();
  await view.waitFor();
  for (const [width, height] of [[320, 568], [844, 390], [390, 852]]) {
    await page.setViewportSize({ width, height });
    const bounds = await editor.boundingBox();
    assert.equal(bounds.width, width);
    assert.equal(bounds.height, height);
    assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1));
    await button("Cover details").click({ trial: true });
  }
  const screenshot = async name => {
    if (process.env.CAMPUSFIND_TEST_SCREENSHOTS && engine === "chromium") {
      await page.screenshot({ path: process.env.CAMPUSFIND_TEST_SCREENSHOTS + "/" + name + ".png" });
    }
  };
  await screenshot("editor");
  await button("Draw").click();
  await button("Arrow").click();
  const box = await view.boundingBox();
  assert.ok(box.width > 300);
  await page.mouse.move(box.x + 30, box.y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + 94, box.y + 71, { steps: 5 });
  await page.mouse.up();
  await button("Done drawing").click();
  await button("Text").click();
  await page.getByLabel("Photo text").fill("Sample");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * .86);
  await button("Apply text").click();
  await button("Adjust").click();
  await page.getByRole("slider").press("ArrowRight");
  await button("Apply adjust").click();
  await button("Cover details").click();
  await screenshot("editor-cover");
  await button("Cover selected area").click();
  const center = () => view.evaluate(canvas => canvas.getContext("2d").getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[0]);
  assert.equal(await center(), 17);
  await button("Undo").click();
  assert.notEqual(await center(), 17);
  await button("Redo").click();
  assert.equal(await center(), 17);
  await button("Rotate clockwise").click();
  await button("Flip horizontally").click();
  await button("Crop").click();
  await button("1:1").click();
  await screenshot("editor-crop");
  await button("Apply crop").click();
  await button("Use edited photo").click();
  await editor.waitFor({ state: "detached" });
  const saved = await photo.evaluate(async img => {
    await img.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, -195, -195);
    return [img.naturalWidth, img.naturalHeight, ctx.getImageData(5, 5, 1, 1).data[0]];
  });
  assert.deepEqual(saved.slice(0, 2), [400, 400]);
  assert.ok(Math.abs(saved[2] - 17) < 4, "The exported JPEG must keep the opaque cover after crop and rotation");
  await button("Remove").click();
  await page.evaluate(() => localStorage.removeItem("campusfind.report-draft.v1.guest.found"));
}

async function checkFoundCamera(page, web) {
  const button = name => page.getByRole("button", { name, exact: typeof name === "string" });
  const form = page.locator("main.create-page");
  await page.evaluate(() => {
    const request = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.requests = [];
    window.tracks = [];
    navigator.mediaDevices.getUserMedia = async constraints => {
      window.requests.push(constraints);
      if (window.deny) throw new DOMException("Test only", "NotAllowedError");
      const stream = await request(constraints);
      window.tracks.push(...stream.getTracks());
      return stream;
    };
  });
  await button("Post an item").click();
  await button(/I found an item/).waitFor();
  assert.equal(await page.evaluate(() => window.requests.length), 0);
  await button(/I lost an item/).click();
  await page.getByRole("dialog", { name: "Item camera" }).waitFor();
  await page.waitForFunction(() => document.querySelector("video")?.videoWidth > 0);
  const picker = page.getByLabel("Add item photos");
  const choosing = page.waitForEvent("filechooser");
  assert.equal(await page.locator(".app-toast").count(), 0, "Old report alerts must not cover camera controls");
  await button("Gallery").click({ trial: true });
  const rect = await page.locator("video").boundingBox();
  const viewport = page.viewportSize();
  assert.equal(rect.width, viewport.width);
  assert.equal(rect.height, viewport.height);
  const galleryButton = await button("Gallery").boundingBox();
  assert.ok(galleryButton.x < viewport.width / 4 && galleryButton.y > viewport.height / 2);
  const input = await page.context().newCDPSession(page);
  const point = y => [{ x: rect.x + rect.width / 2, y: rect.y + y }];
  try {
    await input.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await input.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(rect.height - 20) });
    await input.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(40) });
    await input.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await input.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await input.detach();
  }
  const lostGallery = await choosing;
  const photoFile = { name: "wallet.jpg", mimeType: "image/jpeg", buffer: await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 90;
    canvas.height = 60;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white"; ctx.fillRect(0, 0, 90, 60);
    ctx.fillStyle = "black"; ctx.fillRect(20, 12, 50, 36);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }).then(data => Buffer.from(data, "base64")) };
  const other = { ...photoFile, name: "keys.jpg" };
  await lostGallery.setFiles([photoFile, other]);
  const previewLost = page.getByAltText("Selected photo 1");
  await previewLost.evaluate(img => img.decode());
  await button("My actual item").click();
  const suggestion = page.getByLabel("First photo suggestions");
  await suggestion.getByText("Black wallet", { exact: true }).waitFor();
  assert.equal(await button("Confirm and suggest with AI").count(), 0, "Guests cannot submit photos for private AI processing");
  await button("Show photo 2").click();
  await button("A similar item").click();
  await button("Make cover").click();
  assert.equal(await button("A similar item").getAttribute("aria-pressed"), "true");
  assert.equal(await suggestion.count(), 0, "A reference image never fills the lost item's details");
  await previewLost.evaluate(img => img.decode());
  await button("Remove").click();
  assert.equal(await button("My actual item").getAttribute("aria-pressed"), "true");
  await button("Remove").click();
  await picker.setInputFiles(photoFile);
  await previewLost.evaluate(img => img.decode());
  await button("Remove").click();
  await button("Go back").click();
  await button(/I found an item/).click();
  await page.waitForFunction(() => document.querySelector("video")?.videoWidth > 0);
  const requests = await page.evaluate(() => window.requests);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].audio, false);
  assert.equal(requests[0].video.facingMode.ideal, "environment");
  assert.equal(await page.getByLabel("Item name", { exact: true }).count(), 0);
  await button("Take photo").click();
  const photo = page.getByAltText("Found item photo 1", { exact: true });
  await photo.evaluate(img => img.decode());
  await page.waitForFunction(() => window.tracks.every(track => track.readyState === "ended"));
  assert.equal(await button("Confirm and suggest with AI").count(), 0);
  const first = await photo.getAttribute("src");
  await button("Retake").click();
  await button("Cancel").click();
  assert.equal(await photo.getAttribute("src"), first);
  await button("Retake").click();
  await button("Take photo").click();
  await photo.evaluate(img => img.decode());
  assert.notEqual(await photo.getAttribute("src"), first);
  assert.equal(await page.getByAltText("Found item photo 2").count(), 0);
  await button("Edit photo").click();
  await button("Cover details").click();
  await button("Cover selected area").click();
  await button("Use edited photo").click();
  await photo.evaluate(img => img.decode());
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 760 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await form.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1), "Found photo layout at " + width);
    await button("Use photo").click({ trial: true });
  }

  await page.setViewportSize({ width: 390, height: 852 });
  await button("Use photo").click();
  await page.getByLabel("Found at", { exact: true }).fill("KDL");
  await page.getByLabel("Item name", { exact: true }).fill("Card in a sleeve");
  await page.getByRole("combobox", { name: "Category" }).selectOption("Identity card");
  await page.getByLabel("Public description").fill("A brown leather sleeve.");
  await page.getByText("Private clue (optional)", { exact: true }).click();
  await page.getByLabel(/Private identifying detail/).fill("Private test clue");
  await button("Review report").click();
  const preview = page.getByLabel("Public preview");
  await preview.waitFor();
  assert.equal(await preview.locator("img").count(), 0);
  assert.equal(await page.getByLabel(/Use these photos/).count(), 0);
  await page.getByLabel(/I covered all/).check();
  assert.equal(await preview.locator("img").count(), 1);
  await page.getByLabel(/Use these photos/).check();
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("Private test clue")), false);
  await button("Edit photos").click();
  await button("Remove").click();
  await page.evaluate(() => { window.deny = true; });
  await button("Open camera").click();
  await page.getByText(/Camera access is off/).waitFor();
  assert.equal(await page.getByLabel("Use phone camera").getAttribute("capture"), "environment");
  await page.getByLabel("Choose from gallery").setInputFiles({ name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("bad") });
  await page.getByText(/Photos must be/).waitFor();
  const gallery = page.getByLabel("Choose from gallery");
  const corrupt = { ...photoFile, buffer: photoFile.buffer.subarray(0, 24) };
  await gallery.setInputFiles([corrupt, other]);
  await page.getByText(/couldn’t be opened/).waitFor();
  await photo.evaluate(img => img.decode());
  await button("Remove").click();
  await button("Continue without a photo").click();
  assert.equal(await page.getByLabel("Item name", { exact: true }).inputValue(), "Card in a sleeve");
  await button("Review report").click();
  assert.equal(await preview.locator("img").count(), 0);
  await button("Sign in to publish").click();
  await page.getByRole("dialog").waitFor();
  await page.waitForFunction(() => window.tracks.every(track => track.readyState === "ended"));
  await page.goto(web + "/?post=found", { waitUntil: "domcontentloaded" });
  await page.getByText("Draft restored.", { exact: true }).waitFor();
  assert.equal(await page.getByLabel(/Private identifying detail/).inputValue(), "");
  await button("Start fresh").click();
  await button("Open camera").waitFor();
}

async function checkAssistedReport(page, web) {
  const button = name => page.getByRole("button", { name, exact: true });
  await installWalletCamera(page);
  const check = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === "/api/reports" && url.searchParams.get("type") === "lost" && url.searchParams.get("category") === "Wallet";
  });
  await button("Open camera").click();
  await button("Take photo").click();
  const hint = page.getByLabel("First photo suggestions");
  await hint.getByText("Black wallet", { exact: true }).waitFor();
  assert.match(await hint.innerText(), /rectangular outline/);
  await hint.getByRole("link", { name: /Black leather wallet/ }).waitFor();
  const request = await check;
  assert.equal(request.method(), "GET");
  assert.deepEqual([...new URL(request.url()).searchParams.keys()].sort(), ["category", "limit", "page", "type"]);
  assert.equal(await hint.getByRole("link").count(), 1);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 760 });
    assert.ok(await page.locator("main.create-page").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await page.setViewportSize({ width: 390, height: 852 });
  await button("Use photo").click();
  const nameField = page.getByLabel("Item name", { exact: true });
  const textField = page.getByRole("textbox", { name: "Public description" });
  const colourField = page.getByLabel("Colour (optional)", { exact: true });
  assert.equal(await nameField.inputValue(), "Black wallet");
  assert.equal(await colourField.inputValue(), "Black");
  assert.match(await textField.inputValue(), /black wallet/);
  await nameField.fill("Black folding wallet");
  await textField.fill("A black folding wallet with round corners.");
  await button("Undo suggested details").click();
  assert.equal(await nameField.inputValue(), "Black folding wallet");
  assert.equal(await textField.inputValue(), "A black folding wallet with round corners.");
  assert.equal(await colourField.inputValue(), "");
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("Wallet");
  await colourField.fill("Black");
  assert.equal(await textField.inputValue(), "A black folding wallet with round corners.");
  assert.equal(await page.getByLabel(/Private identifying detail/).inputValue(), "");
  const place = page.getByLabel("Found at", { exact: true });
  assert.equal(await place.inputValue(), "");
  await button("Use my location").click();
  await button("Kenneth Dike Library").waitFor();
  assert.equal(await place.inputValue(), "");
  await button("Kenneth Dike Library").click();
  assert.equal(await place.inputValue(), "Kenneth Dike Library");
  assert.equal(await button("Remove location pin").count(), 0);
  const clue = "A concealed mark under the flap";
  await page.context().setOffline(true);
  await page.getByText(/Public draft saved on this device/).waitFor();
  await page.getByLabel("Item name", { exact: true }).fill("Black folding wallet");
  await page.getByText("Private clue (optional)", { exact: true }).click();
  await page.getByLabel(/Private identifying detail/).fill(clue);
  await button("Review report").click();
  const preview = page.getByLabel("Public preview");
  assert.match(await preview.innerText(), /Black folding wallet/);
  assert.equal(await preview.locator("img").count(), 1);
  assert.ok(await button("Waiting for connection").isDisabled());
  const draft = await page.evaluate(() => localStorage.getItem("campusfind.report-draft.v1.guest.found"));
  assert.match(draft, /Black folding wallet/);
  assert.equal(draft.includes(clue), false);
  assert.doesNotMatch(draft, /latitude|longitude|blob:|data:image/i);
  await page.context().setOffline(false);
  await button("Sign in to publish").waitFor();
  await button("Edit details").click();
  assert.equal(await page.getByLabel(/Private identifying detail/).inputValue(), clue);
  await page.goto(web + "/?post=found", { waitUntil: "domcontentloaded" });
  await page.getByText("Draft restored.", { exact: true }).waitFor();
  await button("Continue without a photo").click();
  assert.equal(await page.getByLabel("Item name", { exact: true }).inputValue(), "Black folding wallet");
  assert.equal(await page.getByLabel(/Private identifying detail/).inputValue(), "");
  await button("Start fresh").click();
  await button("Open camera").waitFor();
}

async function checkReportLayout(page, web) {
  await page.goto(web + "/?report=" + charger._id, { waitUntil: "domcontentloaded" });
  const detail = page.locator(".detail-page");
  const title = detail.getByRole("heading", { name: charger.title });
  await title.waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 768, 860, 1024, 1366, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    const result = await detail.evaluate(panel => {
      const box = selector => panel.querySelector(selector).getBoundingClientRect();
      return {
        clear: box(".detail-toolbar").bottom <= box(".detail-labels").top
          && box(".detail-labels").bottom <= box("h1").top
          && box("h1").bottom <= box(".detail-meta").top,
        overflow: panel.scrollWidth > panel.clientWidth + 1,
      };
    });
    assert.deepEqual(result, { clear: true, overflow: false }, `Report layout at ${width}px`);
  }
  const card = name => page.locator(".browse-card").filter({ hasText: name });
  await page.setViewportSize({ width: 1024, height: 635 });
  await page.waitForFunction(() => {
    const current = document.querySelector(".browse-card[aria-current=true]")?.getBoundingClientRect();
    const pane = document.querySelector(".discover-pane").getBoundingClientRect();
    return current && current.top >= pane.top && current.bottom <= pane.bottom;
  });
  assert.equal(await card(charger.title).getAttribute("aria-current"), "true");
  const art = card(charger.title).locator("img");
  assert.equal(await art.getAttribute("src"), "/report-categories/charger.svg");
  await art.evaluate(image => image.decode());
  const photo = card(wallet.title).locator("img");
  assert.equal(await photo.getAttribute("loading"), "lazy");
  await photo.evaluate(image => image.decode());
  await card(wallet.title).click();
  await detail.getByRole("heading", { name: wallet.title }).waitFor();
  await detail.getByRole("button", { name: "View photo 2 of 2" }).click();
  await detail.evaluate(panel => { panel.scrollTop = 180; });
  assert.ok(await detail.evaluate(panel => {
    const box = selector => panel.querySelector(selector).getBoundingClientRect();
    const gallery = box(".detail-gallery-wrap");
    return panel.scrollTop > 0 && box(".detail-overview").bottom <= gallery.top && gallery.bottom <= box(".detail-body").top;
  }), "Gallery scrolls clear of the report");
  await card(charger.title).click();
  await title.waitFor();
  assert.equal(await detail.evaluate(panel => panel.scrollTop), 0);
  await detail.getByRole("button", { name: "Go back" }).click();
  await detail.waitFor({ state: "detached" });
  await card(charger.title).waitFor();
}

test("guest browsing and reporting fit mobile and desktop layouts", { timeout: 360_000 }, async t => {
  const playwright = await import("playwright").catch(() => {
    throw new Error("Install the optional Playwright test tools using docs/TESTING.md.");
  });
  const profiles = ["chromium", "firefox", "webkit"];
  const engines = process.env.CAMPUSFIND_TEST_BROWSER ? [process.env.CAMPUSFIND_TEST_BROWSER] : profiles;
  assert.ok(engines.every(name => profiles.includes(name)), "Choose chromium, firefox or webkit.");
  let probes = 0;
  let restricted = false;
  let stallRoot = false;
  let aliasChecks = 0;
  let reports = [];
  const backend = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Access-Control-Allow-Origin", request.headers.origin ?? "*");
    response.setHeader("Access-Control-Allow-Credentials", "true");
    const path = new URL(request.url ?? "/", "http://fixture.invalid").pathname;
    if (path === "/api/ready") {
      aliasChecks++;
      return response.end(JSON.stringify({ status: "ready", service: "campusfind-api" }));
    }
    if (path === "/ready") {
      if (stallRoot) return;
      if (restricted) return response.writeHead(403).end();
      if (++probes === 1) {
        response.writeHead(503);
        return response.end(JSON.stringify({ status: "not_ready", reason: "starting", service: "campusfind-api" }));
      }
      return response.end(JSON.stringify({ status: "ready", service: "campusfind-api" }));
    }
    if (path === "/api/auth/me") return response.writeHead(204).end();
    if (path === "/api/reports") return response.end(JSON.stringify({ data: reports, meta: { page: 1, limit: 18, total: reports.length } }));
    if (path === "/api/reports/" + charger._id) return response.end(JSON.stringify({ data: charger }));
    response.writeHead(404);
    return response.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "No fixture report." } }));
  });
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  t.after(() => { backend.close(); backend.closeAllConnections(); });
  const backendOrigin = `http://127.0.0.1:${backend.address().port}`;

  const web = await startWebServer(t, { NEXT_PUBLIC_API_BASE_URL: "/api", API_PROXY_TARGET: backendOrigin });
  // Next dev compiles on the first HTTP request. Finish that work before launching
  // the browser so the navigation timeout measures the app, including cold /ready.
  const entry = await fetch(web, { signal: AbortSignal.timeout(180_000) });
  await entry.text();
  assert.equal(entry.status, 200, "The local test server compiled the entry page");
  for (const engine of engines) {
    await t.test(engine, async () => {
      const browser = await playwright[engine].launch({
        executablePath: engine === "chromium" ? process.env.CAMPUSFIND_CHROMIUM_PATH : undefined,
        args: engine === "chromium" ? ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] : [],
      });
      try {
        reports = [];
        const page = await browser.newPage({ colorScheme: "dark", reducedMotion: "reduce", viewport: { width: 390, height: 852 } });
        const errors = [];
        page.on("pageerror", error => errors.push(error.message.slice(0, 200)));
        page.setDefaultNavigationTimeout(90_000);
        const response = await page.goto(web + "/?report=012345678901234567890123", { waitUntil: "domcontentloaded" });
        assert.equal(response?.status(), 200);
        assert.match(response.headers()["permissions-policy"], /camera=\(self\), microphone=\(\)/);
        await page.getByRole("heading", { name: "No matching campus reports" }).waitFor({ timeout: 60_000 });
        assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");

        // An old profile setting must not suppress report images after an upgrade.
        await page.evaluate(() => localStorage.setItem("campusfind.data-saver", "on"));
        // The public list must work even while both health-check routes are pending.
        const probePath = /\/ready(?:\?|$)/;
        const gate = Promise.withResolvers();
        await page.route(probePath, async route => {
          await gate.promise;
          await route.continue().catch(() => undefined);
        });
        try {
          const feed = page.waitForResponse(res => new URL(res.url()).pathname === "/api/reports");
          await page.reload({ waitUntil: "domcontentloaded" });
          assert.equal((await feed).status(), 200);
          await page.getByRole("heading", { name: "No matching campus reports" }).waitFor();
        } finally {
          gate.resolve();
          await page.unroute(probePath);
        }
        await page.getByRole("button", { name: "Show map" }).waitFor();
        assert.equal(await page.getByRole("button", { name: "Data saver" }).count(), 0);
        assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
        await page.keyboard.press("Tab");
        const mapControl = page.getByRole("button", { name: "Show map" });
        await mapControl.focus();
        assert.ok(await mapControl.evaluate(el => {
          const style = getComputedStyle(el);
          return document.activeElement === el && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 &&
            style.transitionDuration.split(",").every(value => parseFloat(value) === 0);
        }), "Keyboard focus must be visible and reduced motion respected");
        for (const width of [320, 360, 375, 390, 414, 768, 899, 900, 1024, 1280, 1440]) {
          await page.setViewportSize({ width, height: 852 });
          const sizes = await page.evaluate(() => ({ viewport: window.innerWidth, page: document.documentElement.scrollWidth }));
          assert.ok(sizes.page <= sizes.viewport + 1, `Browse overflows at ${width}px`);
          const nav = await page.locator(".app-bottom-nav").boundingBox();
          const title = await page.locator(".discover-title h1").boundingBox();
          assert.ok(nav && title && (width >= 900 ? nav.y + nav.height <= title.y : nav.y > 700),
            `Navigation must use the header on desktop and the bottom dock on mobile at ${width}px`);
          const filters = await page.locator(".browse-filters").boundingBox();
          const watches = await page.locator(".discover-filters .watch-actions").boundingBox();
          assert.ok(filters && watches && Math.abs(filters.y - watches.y) < 6, "Closed filters and saved searches share one row");
        }

        await page.setViewportSize({ width: 390, height: 852 });
        const form = web + "/?post=found";
        const item = page.getByLabel("Item name", { exact: true });
        try {
          if (engine === "chromium") {
            await checkFoundCamera(page, web);
            reports = [{ ...wallet, type: "lost", happenedAt: null }, charger, wallet];
            await checkAssistedReport(page, web);
            reports = [];
          }
          await checkEditor(page, web, engine);
          // A hanging root probe must not lock the form or require a reload.
          stallRoot = true;
          const before = aliasChecks;
          const fallback = page.waitForResponse(res => new URL(res.url()).pathname === "/api/ready" && res.status() === 200);
          await page.goto(form, { waitUntil: "domcontentloaded" });
          await page.getByRole("button", { name: "Continue without a photo" }).click();
          await item.fill("Pencil case");
          await fallback;
          await page.locator(".connection-card").waitFor({ state: "detached" });
          assert.equal(await item.inputValue(), "Pencil case");
          assert.equal(aliasChecks, before + 1);
          stallRoot = false;
          await page.evaluate(() => localStorage.removeItem("campusfind.report-draft.v1.guest.found"));
          restricted = true;
          await page.goto(form, { waitUntil: "domcontentloaded" });
          await page.getByRole("heading", { name: "Found report" }).waitFor({ timeout: 60_000 });
          await page.getByText("Service access restricted", { exact: true }).waitFor();
          assert.equal(await page.getByText("CampusFind is starting…", { exact: true }).count(), 0);
          await page.getByRole("button", { name: "Open camera" }).waitFor();
          assert.equal(await page.locator("video").count(), 0);
          await page.getByRole("button", { name: "Continue without a photo" }).click();
          await item.fill("Green pencil case");
          restricted = false;
          await page.getByRole("button", { name: "Check connection now" }).click();
          await page.getByText("Connection restored", { exact: true }).waitFor();
          assert.equal(await item.inputValue(), "Green pencil case");
          await page.goto(form, { waitUntil: "domcontentloaded" });
          assert.equal(await item.inputValue(), "Green pencil case");
          reports = [charger, wallet];
          await checkReportLayout(page, web);
        } catch (issue) {
          t.diagnostic(JSON.stringify({ errors, headings: await page.locator("h1,h2").allTextContents() }));
          throw issue;
        }
      } finally {
        restricted = false;
        await browser.close();
      }
    });
  }
  assert.ok(probes > 1, "The readiness probe recovered from the fixture startup response.");
});
