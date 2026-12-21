import { randomUUID } from "node:crypto";
import { verifyCampusEmail } from "./email.js";
import { createDownloadUrl, deletePrivateObject, getObjectMetadata, putPrivateObject } from "./object-storage.js";

export async function verifyPrivateImage() {
  const key = "diagnostics/" + randomUUID() + ".png";
  const body = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  try {
    await putPrivateObject({ key, body, contentType: "image/png" });
    const metadata = await getObjectMetadata(key);
    if (metadata.contentType !== "image/png" || metadata.contentLength !== body.length) throw new Error("Metadata mismatch");
    const url = new URL(await createDownloadUrl(key, 60));
    const options = () => ({ redirect: "error" as const, signal: AbortSignal.timeout(10_000) });
    const signed = await fetch(url, options());
    if (!signed.ok || !Buffer.from(await signed.arrayBuffer()).equals(body)) throw new Error("Signed read failed");
    url.search = "";
    const anonymous = await fetch(url, options());
    await anonymous.body?.cancel();
    if (![400, 401, 403, 404].includes(anonymous.status)) throw new Error("Unexpected anonymous access");
  } finally {
    await deletePrivateObject(key);
  }
}

// Optional and time limited. No email, account or report is created.
export async function checkProviders() {
  const checks = [["smtp", verifyCampusEmail], ["storage", verifyPrivateImage]] as const;
  await Promise.all(checks.map(async ([provider, check]) => {
    try {
      await check();
      console.info(JSON.stringify({ event: "provider_check", provider, ok: true }));
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : null;
      const reason = typeof code === "string" && /^[A-Z_]{3,40}$/.test(code) ? code : "CHECK_FAILED";
      console.warn(JSON.stringify({ event: "provider_check", provider, ok: false, reason }));
    }
  }));
}
