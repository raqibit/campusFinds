import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { CompactEncrypt, compactDecrypt } from "jose";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";

export const invalidFactor = () => new AppError(403, "Check your password and code, or request a new invitation if yours expired.", "STAFF_VERIFICATION_FAILED");
export const digest = (input: string) => createHash("sha256").update(input).digest("hex");

export function setupKey(bytes: Buffer) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let result = "", value = 0, bits = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += alphabet[(value >>> bits) & 31];
    }
  }
  if (bits) result += alphabet[(value << (5 - bits)) & 31];
  return result;
}

// RFC 6238 authenticator defaults. Consume the time step atomically in the grant.
export function matchingStep(secret: Buffer, input: string, now = Date.now()) {
  const current = Math.floor(now / 30_000);
  for (const step of [current, current - 1, current + 1]) {
    if (step < 0) continue;
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const mac = createHmac("sha1", secret).update(counter).digest();
    const number = mac.readUInt32BE(mac[mac.length - 1]! & 15) & 0x7fffffff;
    const expected = Buffer.from(String(number % 1_000_000).padStart(6, "0"));
    if (/^\d{6}$/.test(input) && timingSafeEqual(expected, Buffer.from(input))) return step;
  }
  throw invalidFactor();
}

const key = () => Buffer.from(env.STAFF_MFA_KEY, "base64url");
export async function sealFactor(secret: Buffer, context: string) {
  return new CompactEncrypt(secret).setProtectedHeader({ alg: "dir", enc: "A256GCM", kid: digest(context) }).encrypt(key());
}

export async function openFactor(value: string, context: string) {
  try {
    const { plaintext, protectedHeader } = await compactDecrypt(value, key(), {
      keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"],
    });
    if (protectedHeader.kid !== digest(context) || plaintext.byteLength !== 20) throw invalidFactor();
    return Buffer.from(plaintext);
  } catch {
    throw invalidFactor();
  }
}

export function randomCode() {
  return randomBytes(12).toString("hex");
}
