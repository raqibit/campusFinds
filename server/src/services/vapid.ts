import { createPrivateKey, sign } from "node:crypto";

type VapidCredentials = { publicKey: string; privateKey: string; subject: string };

export function makeVapidAuthorization(endpoint: string, credentials: VapidCredentials, now = Date.now()) {
  const publicPoint = Buffer.from(credentials.publicKey, "base64url");
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: publicPoint.subarray(1, 33).toString("base64url"),
      y: publicPoint.subarray(33, 65).toString("base64url"),
      d: credentials.privateKey,
    },
  });

  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = encode({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 3600, sub: credentials.subject });
  const unsigned = encode({ typ: "JWT", alg: "ES256" }) + "." + claims;
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return "vapid t=" + unsigned + "." + signature + ", k=" + credentials.publicKey;
}
