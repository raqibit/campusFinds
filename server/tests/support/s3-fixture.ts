import { once } from "node:events";
import { createServer } from "node:http";

// Only the transport is simulated. Uploads, metadata, keys and signed URLs use the application SDK.
export async function startTestStorage() {
  if (process.env.NODE_ENV !== "test") throw new Error("Test mode required.");
  const bucket = "campusfind-fixture";
  const prefix = "/storage/v1/s3/" + bucket + "/";
  const objects = new Map<string, { bytes: Buffer; type: string }>();
  let clockOffset = 0;
  const service = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://fixture.invalid");
    const fail = (status: number) => { response.writeHead(status); response.end(); };
    if (request.headers["x-amz-sdk-checksum-algorithm"] || request.headers["x-amz-checksum-mode"]) return fail(400);
    if (!url.pathname.startsWith(prefix) || url.pathname === prefix) return fail(404);
    const key = decodeURIComponent(url.pathname.slice(prefix.length));
    if (key.startsWith("denied/")) return fail(403);
    if (!request.headers.authorization) {
      const date = url.searchParams.get("X-Amz-Date") ?? "";
      const sent = Date.parse(date.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
      const ttl = Number(url.searchParams.get("X-Amz-Expires"));
      if (request.method !== "GET" || !url.searchParams.has("X-Amz-Signature") ||
          !Number.isFinite(sent) || !Number.isFinite(ttl) || ttl <= 0 || sent + ttl * 1000 <= Date.now() + clockOffset) return fail(403);
    }
    if (request.method === "PUT") {
      if (request.headers["cache-control"] !== "private, no-store") return fail(400);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      objects.set(key, { bytes: Buffer.concat(chunks), type: request.headers["content-type"] ?? "" });
      return response.end();
    }
    if (request.method === "DELETE") {
      objects.delete(key);
      response.writeHead(204);
      return response.end();
    }
    const stored = objects.get(key);
    if (!stored) return fail(404);
    response.setHeader("Content-Type", stored.type);
    response.setHeader("Content-Length", stored.bytes.length);
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("Content-Disposition", url.searchParams.get("response-content-disposition") ?? "inline");
    response.end(request.method === "HEAD" ? undefined : stored.bytes);
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const address = service.address();
  if (!address || typeof address !== "object") throw new Error("Cannot start fixture.");
  const origin = "http://127.0.0.1:" + address.port;
  Object.assign(process.env, {
    UPLOAD_STORAGE: "s3", S3_BUCKET: bucket, S3_REGION: "us-west-2",
    S3_ENDPOINT: origin + "/storage/v1/s3", S3_PUBLIC_ENDPOINT: origin + "/storage/v1/s3",
    S3_ACCESS_KEY_ID: "fixture-access-key", S3_SECRET_ACCESS_KEY: "fixture-secret-key",
  });
  return {
    count: () => objects.size,
    base: origin + prefix,
    setClockOffset: (seconds: number) => { clockOffset = seconds * 1000; },
    close: () => {
      service.closeAllConnections();
      service.close();
      objects.clear();
    },
  };
}
