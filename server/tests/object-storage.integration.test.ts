import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";

test("private S3 media uses path-style addressing and short-lived signed downloads", {
  skip: process.env.RUN_API_INTEGRATION_TESTS !== "1",
}, async t => {
  assert.equal(process.env.NODE_ENV, "test");
  const bucket = "campusfind-fixture";
  const key = "report-media/fixture-user/fixture.jpg";
  const objectPath = "/storage/v1/s3/" + bucket + "/" + key;
  let saved: Buffer | undefined;
  const service = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://fixture.invalid");
    if (request.headers["x-amz-sdk-checksum-algorithm"] || request.headers["x-amz-checksum-mode"]) {
      response.writeHead(400);
      return response.end();
    }
    if (url.pathname !== objectPath) { response.writeHead(404); return response.end(); }
    if (request.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      saved = Buffer.concat(chunks);
      return response.end();
    }
    if (request.method === "DELETE") {
      saved = undefined;
      response.writeHead(204);
      return response.end();
    }
    if (!saved || (!request.headers.authorization && !url.searchParams.has("X-Amz-Signature"))) {
      response.writeHead(saved ? 403 : 404);
      return response.end();
    }
    response.setHeader("Content-Type", "image/jpeg");
    response.setHeader("Content-Length", saved.length);
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("Content-Disposition", url.searchParams.get("response-content-disposition") ?? "inline");
    return response.end(request.method === "HEAD" ? undefined : saved);
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  t.after(() => { service.close(); service.closeAllConnections(); });
  const address = service.address();
  assert.ok(address && typeof address === "object");
  const loopback = `http://127.0.0.1:${address.port}`;
  Object.assign(process.env, {
    UPLOAD_STORAGE: "s3", S3_BUCKET: bucket, S3_REGION: "us-west-2",
    S3_ENDPOINT: loopback + "/storage/v1/s3", S3_PUBLIC_ENDPOINT: loopback + "/storage/v1/s3",
    S3_ACCESS_KEY_ID: "fixture-access-key", S3_SECRET_ACCESS_KEY: "fixture-secret-key",
  });
  const storage = await import("../src/services/object-storage.js");
  const bytes = Buffer.from("isolated image payload");
  await storage.putPrivateObject({ key, body: bytes, contentType: "image/jpeg" });
  assert.deepEqual(await storage.getObjectMetadata(key), { contentType: "image/jpeg", contentLength: bytes.length });
  assert.equal((await fetch(loopback + objectPath)).status, 403);
  const url = new URL(await storage.createDownloadUrl(key, 120));
  assert.equal(url.pathname, objectPath);
  assert.equal(url.searchParams.has("x-amz-checksum-mode"), false);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "120");
  const download = await fetch(url);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("Content-Disposition"), "attachment");
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  await storage.deletePrivateObject(key);
  assert.equal((await fetch(url)).status, 404);
});
