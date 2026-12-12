import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { startWebServer } from "./support/web-server.mjs";

test("guest browsing and reporting fit mobile and desktop layouts", { timeout: 240_000 }, async t => {
  const playwright = await import("playwright").catch(() => {
    throw new Error("Install the optional Playwright test tools using docs/TESTING.md.");
  });
  const profiles = ["chromium", "firefox", "webkit"];
  const engines = process.env.CAMPUSFIND_TEST_BROWSER ? [process.env.CAMPUSFIND_TEST_BROWSER] : profiles;
  assert.ok(engines.every(name => profiles.includes(name)), "Choose chromium, firefox or webkit.");
  let probes = 0;
  const backend = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Access-Control-Allow-Origin", request.headers.origin ?? "*");
    response.setHeader("Access-Control-Allow-Credentials", "true");
    const path = new URL(request.url ?? "/", "http://fixture.invalid").pathname;
    if (path === "/ready") {
      if (++probes === 1) {
        response.writeHead(503);
        return response.end(JSON.stringify({ status: "not_ready", reason: "starting", service: "campusfind-api" }));
      }
      return response.end(JSON.stringify({ status: "ready", service: "campusfind-api" }));
    }
    if (path === "/api/reports") return response.end(JSON.stringify({ data: [], meta: { page: 1, limit: 18, total: 0 } }));
    response.writeHead(404);
    return response.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "No fixture report." } }));
  });
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  t.after(() => { backend.close(); backend.closeAllConnections(); });
  const backendOrigin = `http://127.0.0.1:${backend.address().port}`;

  const web = await startWebServer(t, { NEXT_PUBLIC_API_BASE_URL: "/api", API_PROXY_TARGET: backendOrigin });
  for (const engine of engines) {
    await t.test(engine, async () => {
      const browser = await playwright[engine].launch();
      try {
        const page = await browser.newPage({ colorScheme: "dark", reducedMotion: "reduce", viewport: { width: 390, height: 852 } });
        const response = await page.goto(web + "/?report=012345678901234567890123", { waitUntil: "domcontentloaded" });
        assert.equal(response?.status(), 200);
        await page.getByRole("heading", { name: "No matching campus reports" }).waitFor({ timeout: 60_000 });
        assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");

        const saver = page.getByRole("button", { name: "Data saver" });
        await saver.click();
        assert.equal(await saver.getAttribute("aria-pressed"), "true");
        await page.reload({ waitUntil: "domcontentloaded" });
        await saver.waitFor();
        assert.equal(await saver.getAttribute("aria-pressed"), "true");
        for (const width of [320, 360, 375, 390, 414, 768, 1024, 1280, 1440]) {
          await page.setViewportSize({ width, height: 852 });
          const sizes = await page.evaluate(() => ({ viewport: window.innerWidth, page: document.documentElement.scrollWidth }));
          assert.ok(sizes.page <= sizes.viewport + 1, `Browse overflows at ${width}px`);
        }

        await page.setViewportSize({ width: 390, height: 852 });
        await page.goto(web + "/?post=found", { waitUntil: "domcontentloaded" });
        await page.getByText("Found report", { exact: true }).waitFor();
      } finally {
        await browser.close();
      }
    });
  }
  assert.ok(probes > 1, "The readiness probe recovered from the fixture startup response.");
});
