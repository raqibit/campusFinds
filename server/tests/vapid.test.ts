import assert from "node:assert/strict";
import { createECDH, createPublicKey, verify } from "node:crypto";
import test from "node:test";
import { isSupportedPushEndpoint } from "../src/config/push-preferences.js";
import { makeVapidAuthorization } from "../src/services/vapid.js";

test("VAPID creates a valid ES256 assertion scoped to the push origin", () => {
  const keyPair = createECDH("prime256v1");
  const point = keyPair.generateKeys();
  const secret = keyPair.getPrivateKey();
  const privateKey = Buffer.concat([Buffer.alloc(32 - secret.length), secret]).toString("base64url");
  const publicKey = point.toString("base64url");
  const subject = "mailto:campusfind@example.test";
  const endpoint = "https://fcm.googleapis.com/fcm/send/test-device";
  const header = makeVapidAuthorization(endpoint, { publicKey, privateKey, subject }, 2_000_000);
  assert.ok(header.endsWith(", k=" + publicKey));
  const [algorithm, claims, signature] = header.slice("vapid t=".length).split(",")[0].split(".");
  assert.deepEqual(JSON.parse(Buffer.from(algorithm, "base64url").toString()), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url").toString()), { aud: "https://fcm.googleapis.com", exp: 5600, sub: subject });

  const key = createPublicKey({ format: "jwk", key: {
    kty: "EC", crv: "P-256",
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33, 65).toString("base64url"),
  } });
  assert.equal(verify("sha256", Buffer.from(algorithm + "." + claims), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), true);
});

test("device registration restricts outbound destinations to HTTPS push services", () => {
  assert.equal(isSupportedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/test"), true);
  assert.equal(isSupportedPushEndpoint("https://web.push.apple.com/test"), true);
  assert.equal(isSupportedPushEndpoint("https://fcm.googleapis.com.example.test/fcm/send/test"), false);
  assert.equal(isSupportedPushEndpoint("http://fcm.googleapis.com/fcm/send/test"), false);
  assert.equal(isSupportedPushEndpoint("https://fcm.googleapis.com:8443/fcm/send/test"), false);
  assert.equal(isSupportedPushEndpoint("https://127.0.0.1/test"), false);
});
