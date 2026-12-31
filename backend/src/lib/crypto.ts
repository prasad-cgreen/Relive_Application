import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";

export const hashMobile = (value: string) => createHmac("sha256", env.SESSION_SECRET).update(`mobile:${value}`).digest("hex");
export const hashPan = (value: string) => createHmac("sha256", env.SESSION_SECRET).update(`pan:${value}`).digest("hex");
export const hashOtp = (transactionId: string, otp: string) => createHmac("sha256", env.OTP_PEPPER).update(`${transactionId}:${otp}`).digest("hex");
export const hashToken = (token: string) => createHmac("sha256", env.SESSION_SECRET).update(`session:${token}`).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
export const secureEqual = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

// Compares passwords in constant time (both hashed first, so their lengths don't show either).
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const samePassword = (given: string, stored: string) => secureEqual(sha256(given), sha256(stored));

// AES-256-GCM for values we must read back (e.g. the mobile number sent to bureaus). Format: iv.tag.ciphertext (base64url)
const dataKey = createHash("sha256").update(env.DATA_ENCRYPTION_KEY).digest();
export const encrypt = (plain: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dataKey, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
};
export const decrypt = (sealed: string) => {
  const [iv, tag, body] = sealed.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", dataKey, iv!);
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(body!), decipher.final()]).toString("utf8");
};

// Partners' documents: their own key (without one, onboarding is off and this isn't used), and bytes in and out. `place` (whose it is, and which one) is sealed in, so a photo
// that is moved to someone else's row in the database can't be opened. Format: iv (12), tag (16), ciphertext.
const kycKey = createHash("sha256").update(env.KYC_ENCRYPTION_KEY ?? "").digest();
export const sealBytes = (plain: Uint8Array, place: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", kycKey, iv).setAAD(Buffer.from(place));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return new Uint8Array(Buffer.concat([iv, cipher.getAuthTag(), body]));
};
export const openBytes = (sealed: Uint8Array, place: string) => {
  const bytes = Buffer.from(sealed);
  const decipher = createDecipheriv("aes-256-gcm", kycKey, bytes.subarray(0, 12)).setAAD(Buffer.from(place));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
};
export const hashAccount = (value: string) => createHmac("sha256", env.SESSION_SECRET).update(`account:${value}`).digest("hex");
