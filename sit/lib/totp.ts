// KAN-2451: RFC 6238 time-based one-time password (HMAC-SHA-1, 6 digits, 30 s step) for SIT cases.
// Deliberately independent of apps/api: if the product's own helper were wrong, a test that reused it
// would agree with the bug. tests/sit-totp-helper.test.ts pins this file to the RFC's fixed vectors.
import { createHmac } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_MS = 30_000;

function base32Decode(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[\s=]+/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error(`not a base32 character: ${JSON.stringify(ch)}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** The 30-second step number a moment falls in. */
export function stepAt(atMs: number = Date.now()): number {
  return Math.floor(atMs / STEP_MS);
}

/** The 6-digit code for an explicit step number (RFC 4226 HOTP with the step as counter). */
export function totpAtStep(base32Secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Decode(base32Secret)).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 0x0f;
  const binary =
    ((mac.readUInt8(offset) & 0x7f) << 24) | (mac.readUInt8(offset + 1) << 16) | (mac.readUInt8(offset + 2) << 8) | mac.readUInt8(offset + 3);
  return String(binary % 1_000_000).padStart(6, "0");
}

/** The code for the step containing `atMs` (default now); `stepOffset` -1 / +1 gives the previous / next step's code. */
export function totpNow(base32Secret: string, atMs: number = Date.now(), stepOffset = 0): string {
  return totpAtStep(base32Secret, stepAt(atMs) + stepOffset);
}
