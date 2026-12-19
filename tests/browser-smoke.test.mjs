import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { startWebServer } from "./support/web-server.mjs";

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
  let reports = [];
  const backend = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Access-Control-Allow-Origin", request.headers.origin ?? "*");
    response.setHeader("Access-Control-Allow-Credentials", "true");
    const path = new URL(request.url ?? "/", "http://fixture.invalid").pathname;
    if (path === "/ready") {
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
      });
      try {
        reports = [];
        const page = await browser.newPage({ colorScheme: "dark", reducedMotion: "reduce", viewport: { width: 390, height: 852 } });
        const errors = [];
        page.on("pageerror", error => errors.push(error.message.slice(0, 200)));
        page.setDefaultNavigationTimeout(90_000);
        const response = await page.goto(web + "/?report=012345678901234567890123", { waitUntil: "domcontentloaded" });
        assert.equal(response?.status(), 200);
        await page.getByRole("heading", { name: "No matching campus reports" }).waitFor({ timeout: 60_000 });
        assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");

        // An old profile setting must not suppress report images after an upgrade.
        await page.evaluate(() => localStorage.setItem("campusfind.data-saver", "on"));
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: "Show map" }).waitFor();
        assert.equal(await page.getByRole("button", { name: "Data saver" }).count(), 0);
        assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
        for (const width of [320, 360, 375, 390, 414, 768, 1024, 1280, 1440]) {
          await page.setViewportSize({ width, height: 852 });
          const sizes = await page.evaluate(() => ({ viewport: window.innerWidth, page: document.documentElement.scrollWidth }));
          assert.ok(sizes.page <= sizes.viewport + 1, `Browse overflows at ${width}px`);
        }

        await page.setViewportSize({ width: 390, height: 852 });
        const form = web + "/?post=found";
        const item = page.getByLabel("Item name", { exact: true });
        try {
          restricted = true;
          await page.goto(form, { waitUntil: "domcontentloaded" });
          await page.getByRole("heading", { name: "Found report" }).waitFor({ timeout: 60_000 });
          await page.getByText("Service access restricted", { exact: true }).waitFor();
          assert.equal(await page.getByText("CampusFind is starting…", { exact: true }).count(), 0);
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
