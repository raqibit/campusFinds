#!/usr/bin/env node
import assert from "node:assert/strict";

const {
  CAMPUSFIND_API_URL: configuredApiUrl,
  CAMPUSFIND_CLAIMANT_TOKEN: claimantToken,
  CAMPUSFIND_ADMIN_TOKEN: adminToken,
  CAMPUSFIND_MATCH_ID: matchId,
} = process.env;

if (!configuredApiUrl || !claimantToken || !adminToken || !matchId) {
  console.error("Set CAMPUSFIND_API_URL, CAMPUSFIND_CLAIMANT_TOKEN, CAMPUSFIND_ADMIN_TOKEN and CAMPUSFIND_MATCH_ID.");
  process.exit(2);
}

const apiUrl = configuredApiUrl.replace(/\/+$/, "");
const testPdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

async function request(path, { token, method = "GET", json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (json) headers["Content-Type"] = "application/json";
  const response = await fetch(apiUrl + path, {
    method,
    headers,
    body: json ? JSON.stringify(json) : form,
    signal: AbortSignal.timeout(15000),
  });
  const body = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
  return { status: response.status, data: body?.data };
}

async function main() {
  const form = new FormData();
  form.set("purpose", "claim-evidence");
  form.set("file", new Blob([testPdf], { type: "application/pdf" }), "campusfind-smoke-test.pdf");
  const uploaded = await request("/uploads", { method: "POST", token: claimantToken, form });
  assert.equal(uploaded.status, 201, "upload evidence through the CampusFind API");
  const { key, contentType, size } = uploaded.data;
  assert.match(key, /^claim-evidence\//);
  assert.equal(contentType, "application/pdf");
  assert.equal(size, testPdf.length);

  let claim;
  try {
    claim = await request("/claims", {
      method: "POST",
      token: claimantToken,
      json: { matchId, privateDetail: "Synthetic CampusFind smoke-test evidence.", proofKeys: [key] },
    });
    assert.equal(claim.status, 201, "attach the evidence to a new claim");
  } catch (error) {
    await request("/uploads/release", { method: "POST", token: claimantToken, json: { purpose: "claim-evidence", key } }).catch(() => undefined);
    throw error;
  }

  assert.ok(claim.data?.id, "receive the new claim ID");
  assert.equal((await request("/uploads/public?key=" + encodeURIComponent(key))).status, 404, "claim evidence is private");
  const evidencePath = "/admin/claims/" + claim.data.id + "/evidence/0";
  assert.equal((await request(evidencePath)).status, 401, "guests cannot download evidence");
  assert.equal((await request(evidencePath, { token: claimantToken })).status, 403, "students cannot download reviewer evidence");

  const evidence = await request(evidencePath, { token: adminToken });
  assert.equal(evidence.status, 200, "administrators can request a download link");
  assert.equal(evidence.data?.expiresInSeconds, 300);
  assert.ok(evidence.data?.url);
  const download = await fetch(evidence.data.url, { signal: AbortSignal.timeout(15000) });
  assert.equal(download.status, 200, "the signed URL downloads from object storage");
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), testPdf);
  console.log("PASS: private evidence uploaded, attached and downloaded with matching bytes.");
}

main().catch((error) => {
  console.error("FAIL: " + error.message);
  process.exitCode = 1;
});
