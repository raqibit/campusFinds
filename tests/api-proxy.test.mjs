import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, get } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { startWebServer } from "./support/web-server.mjs";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

test("the same-origin rewrite forwards HTTP semantics through Next.js", { timeout: 120_000 }, async t => {
  const received = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const upstream = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "private, no-store");
    if (request.url === "/ready" || request.url === "/health") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ service: "campusfind-api", status: request.url === "/ready" ? "ready" : "ok" }));
      return;
    }
    if (request.url === "/api/media") {
      response.writeHead(302, { Location: "https://storage.example.invalid/image?signature=fixture" });
      response.end();
      return;
    }
    if (request.url === "/api/wait") {
      response.once("close", disconnected.resolve);
      received.resolve();
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    response.setHeader("Content-Type", "application/json");
    response.setHeader("Set-Cookie", [
      "campusfind_access=fixture; HttpOnly; Path=/; SameSite=Lax",
      "campusfind_refresh=fixture; HttpOnly; Path=/api/auth; SameSite=Lax",
    ]);
    response.writeHead(202);
    response.end(JSON.stringify({
      path: request.url, method: request.method, cookie: request.headers.cookie, origin: request.headers.origin,
      client: request.headers["x-campusfind-client"], body: Buffer.concat(chunks).toString(),
    }));
  });
  const upstreamOrigin = await listen(upstream);
  t.after(() => { upstream.close(); upstream.closeAllConnections(); });
  const webOrigin = await startWebServer(t, { NEXT_PUBLIC_API_BASE_URL: "/api", API_PROXY_TARGET: upstreamOrigin });

  for (const [path, status] of [["/ready", "ready"], ["/health", "ok"]]) {
    const response = await fetch(webOrigin + path);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, status);
  }

  const form = new FormData();
  form.set("purpose", "report-media");
  form.set("file", new Blob(["image fixture"], { type: "image/png" }), "fixture.png");
  const upload = await fetch(webOrigin + "/api/uploads?type=found%20item", {
    method: "POST",
    headers: { Cookie: "campusfind_access=fixture", Origin: webOrigin, "X-CampusFind-Client": "1" },
    body: form,
  });
  assert.equal(upload.status, 202);
  assert.match(upload.headers.get("Cache-Control"), /no-store/);
  assert.equal(upload.headers.getSetCookie().length, 2);
  const result = await upload.json();
  assert.equal(result.path, "/api/uploads?type=found%20item");
  assert.equal(result.method, "POST");
  assert.equal(result.client, "1");
  assert.equal(result.cookie, "campusfind_access=fixture");
  assert.equal(result.origin, webOrigin);
  assert.match(result.body, /image fixture/);
  assert.match(result.body, /filename="fixture.png"/);

  const media = await fetch(webOrigin + "/api/media", { redirect: "manual" });
  assert.equal(media.status, 302);
  assert.equal(media.headers.get("Location"), "https://storage.example.invalid/image?signature=fixture");

  const request = get(webOrigin + "/api/wait");
  request.on("error", () => {});
  try {
    await Promise.race([received.promise, delay(5_000, null, { ref: false }).then(() => {
      throw new Error("The cancellation fixture did not reach the upstream.");
    })]);
    request.destroy();
    await Promise.race([disconnected.promise, delay(5_000, null, { ref: false }).then(() => {
      throw new Error("The proxy kept the cancelled upstream request open.");
    })]);
  } finally {
    request.destroy();
  }
});
