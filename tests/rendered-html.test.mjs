import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { Script } from "node:vm";

const buildDir = new URL("../.next/", import.meta.url);

test("the production build renders the CampusFind entry and serves its client assets", async () => {
  const html = await readFile(new URL("server/app/index.html", buildDir), "utf8");
  assert.match(html, /<title>CampusFind/);
  const samplePreview = process.env.VERCEL_ENV === "preview"
    && process.env.CAMPUSFIND_PREVIEW_FIXTURES === "true"
    && !process.env.NEXT_PUBLIC_API_BASE_URL?.trim()
    && !process.env.API_PROXY_TARGET?.trim()
    && process.env.NEXT_PUBLIC_MAINTENANCE_MODE !== "true";
  assert.equal(html.includes("Sample reports only"), samplePreview);
  const apiPreview = process.env.VERCEL_ENV === "preview" && !samplePreview
    && Boolean(process.env.API_PROXY_TARGET?.trim() || process.env.NEXT_PUBLIC_API_BASE_URL?.trim())
    && process.env.NEXT_PUBLIC_MAINTENANCE_MODE !== "true";
  assert.equal(html.includes("Preview · Use test data only"), apiPreview);
  if (apiPreview || samplePreview) {
    assert.match(html, /name="robots" content="noindex, nofollow"/);
    assert.doesNotMatch(html, /CampusFind is temporarily unavailable/);
  }
  if (html.includes("CampusFind is temporarily unavailable")) {
    assert.match(html, /name="robots" content="noindex, nofollow"/);
    assert.doesNotMatch(html, /http:\/\/localhost:3000/);
  } else {
    assert.match(html, /class="[^"]*splash-orbit/);
    if (!samplePreview && process.env.VERCEL_ENV !== "preview" && process.env.NEXT_PUBLIC_SITE_URL?.startsWith("https://")) {
      const canonical = new URL("/", process.env.NEXT_PUBLIC_SITE_URL).href;
      const href = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
      assert.equal(new URL(href).href, canonical);
      assert.ok(html.includes(`content="${new URL("/og.png", canonical).href}"`));
      const sitemap = await readFile(new URL("server/app/sitemap.xml.body", buildDir), "utf8");
      assert.ok(sitemap.includes(`<loc>${canonical}</loc>`));
    }
  }
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);

  const clientScripts = [...html.matchAll(/<script[^>]+src="\/_next\/(static\/[^"]+\.js)"/g)];
  assert.ok(clientScripts.length > 0, "the entry needs a client script for onboarding");
  await Promise.all(clientScripts.map(([, path]) => access(new URL(path, buildDir))));
});

test("the first paint follows the device theme for guests and restores the signed-in account theme", async () => {
  const html = await readFile(new URL("server/app/index.html", buildDir), "utf8");
  const themeSource = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
    .map(([, script]) => script)
    .find(script => script.includes("document.documentElement.dataset.theme"));
  assert.ok(themeSource, "the root layout should set a theme before hydration");
  const bootstrap = new Script(themeSource);

  function firstPaint(stored, dark) {
    const dataset = {};
    bootstrap.runInNewContext({
      document: { documentElement: { dataset } },
      localStorage: { getItem: key => stored[key] ?? null },
      matchMedia: () => ({ matches: dark }),
    });
    return dataset.theme;
  }

  const stored = { "campusfind-theme": "dark", "campusfind-theme:campus-user": "dim" };
  assert.equal(firstPaint(stored, false), "light");
  assert.equal(firstPaint(stored, true), "dark");
  assert.equal(firstPaint({ ...stored, campusfind_session: "invalid session" }, false), "light");
  assert.equal(firstPaint({ ...stored, campusfind_session: JSON.stringify({ user: { id: "other-user" } }) }, false), "light");
  assert.equal(firstPaint({ ...stored, campusfind_session: JSON.stringify({ user: { id: "campus-user" } }) }, false), "dim");
});
