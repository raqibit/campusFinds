import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const buildDir = new URL("../.next/", import.meta.url);

test("the production build renders the CampusFind entry and serves its client assets", async () => {
  const html = await readFile(new URL("server/app/index.html", buildDir), "utf8");
  assert.match(html, /<title>CampusFind/);
  assert.match(html, /class="[^"]*splash-orbit/);
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);

  const clientScripts = [...html.matchAll(/<script[^>]+src="\/_next\/(static\/[^"]+\.js)"/g)];
  assert.ok(clientScripts.length > 0, "the entry needs a client script for onboarding");
  await Promise.all(clientScripts.map(([, path]) => access(new URL(path, buildDir))));
});
