import { createHash, randomBytes } from "node:crypto";

export function prefixedId(prefix: string): string {
  const raw = randomBytes(10).toString("hex");
  return `${prefix}_${raw}`;
}

export function etagFrom(value: string): string {
  return `"${createHash("sha256").update(value).digest("hex").slice(0, 32)}"`;
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}
