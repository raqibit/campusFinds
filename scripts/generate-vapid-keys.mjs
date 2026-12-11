import { createECDH } from "node:crypto";

const keys = createECDH("prime256v1");
keys.generateKeys();
const privateKey = keys.getPrivateKey();
const paddedPrivateKey = Buffer.concat([Buffer.alloc(32 - privateKey.length), privateKey]);

console.log("VAPID_PUBLIC_KEY=" + keys.getPublicKey().toString("base64url"));
console.log("VAPID_PRIVATE_KEY=" + paddedPrivateKey.toString("base64url"));
