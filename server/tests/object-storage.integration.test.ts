import assert from "node:assert/strict";
import { startTestStorage } from "./support/s3-fixture.js";
import test from "node:test";

test("private S3 media uses path-style addressing and short-lived signed downloads", {
  skip: process.env.RUN_API_INTEGRATION_TESTS !== "1",
}, async t => {
  assert.equal(process.env.NODE_ENV, "test");
  const fixture = await startTestStorage();
  t.after(fixture.close);
  const key = "report-media/fixture-user/fixture.jpg";
  const objectUrl = fixture.base + key;
  const storage = await import("../src/services/object-storage.js");
  const { verifyPrivateImage } = await import("../src/services/provider-check.js");
  await verifyPrivateImage();
  assert.equal(fixture.count(), 0);
  const bytes = Buffer.from("isolated image payload");
  await storage.putPrivateObject({ key, body: bytes, contentType: "image/jpeg" });
  assert.deepEqual(await storage.getObjectMetadata(key), { contentType: "image/jpeg", contentLength: bytes.length });
  assert.equal((await fetch(objectUrl)).status, 403);
  const url = new URL(await storage.createDownloadUrl(key, 120));
  assert.equal(url.pathname, new URL(objectUrl).pathname);
  assert.equal(url.searchParams.has("x-amz-checksum-mode"), false);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "120");
  const download = await fetch(url);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("Content-Disposition"), "attachment");
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  assert.deepEqual(await storage.getPrivateObjectBuffer(key), bytes);
  fixture.setClockOffset(121);
  assert.equal((await fetch(url)).status, 403);
  const diagnostics = t.mock.method(console, "error", () => {});
  await assert.rejects(storage.getPrivateObjectBuffer("denied/private-fixture.jpg"), { code: "UPLOAD_STORAGE_UNAVAILABLE" });
  const diagnostic = JSON.parse(String(diagnostics.mock.calls[0]?.arguments[0]));
  assert.equal(diagnostic.status, 403);
  assert.deepEqual(Object.keys(diagnostic).sort(), ["event", "reason", "status"]);
  assert.equal(JSON.stringify(diagnostic).includes("private-fixture"), false);
  diagnostics.mock.restore();
  fixture.setClockOffset(0);
  await storage.deletePrivateObject(key);
  assert.equal((await fetch(url)).status, 404);
});
