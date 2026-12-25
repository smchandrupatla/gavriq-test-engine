// KAN-2451: dummy users with a real authenticator, for the live second-factor cases (187 to 191).
//
// The product never accepts a client-chosen TOTP secret (that would be a backdoor), so there is no
// "known fixed secret" to preload. Each user is created through the admin API, enrolled through the
// real enrol/start + enrol/confirm routes, and the fixture keeps the secret the API returned and
// computes codes from it (sit/lib/totp.ts, checked against the RFC 6238 vectors). Every user is
// deleted in a finally, even when the case throws or an enrolment fails half way; the credential and
// its backup codes cascade with the user.
//
// Call withAuthenticatorUsers while the "Require authenticator" switch is Off (the default on test
// stacks): creating a user signs it in with its password alone, which a stack that requires the
// second factor answers with enrolment_required. Switch it on inside the callback with withRequire.
import { randomBytes } from "node:crypto";
import { raw } from "./pentest/http.ts";
import { adminToken, forgetAdminToken, withThrowawayUsers } from "./pentest/provision.ts";
import { ENV } from "./env.ts";
import { restoreRequireOff } from "./requireOff.ts";
import { must } from "./must.ts";
import { totpNow } from "./totp.ts";

export type SignInExtra = {
  /** The authentication code. Default: the current code when the user is enrolled, none otherwise. "" sends an empty code. */
  code?: string;
  backupCode?: string;
  /** Default: the user's current password. */
  password?: string;
};

export type AuthUser = {
  id: string;
  username: string;
  password: string;
  /** The base32 secret enrol/start returned; null for a user created with `enrol: false`. */
  secret: string | null;
  /** The eight backup codes enrol/confirm returned (once); empty when not enrolled. */
  backupCodes: string[];
  /** A bearer token from the user's own (password-only) session, used for the enrolment calls. */
  token: string;
  /** The code for the current step, or the previous (-1) / next (+1) step. Throws when not enrolled. */
  code(stepOffset?: number): string;
  /** POST /api/v1/session/login as this user. A new request every time, never reusing the setup session. */
  signIn(extra?: SignInExtra): Promise<{ status: number; json: SignInJson | undefined }>;
};

/** The parts of a /session/login answer the second-factor cases read; the real body can carry more. */
export type SignInJson = {
  token?: string;
  mfa?: { status?: string; ticket?: string; expiresIn?: number };
  error?: { code?: string; message?: string; fields?: Record<string, string> };
};

export type AuthUserSpec = { key: string; enrol: boolean };

let counter = 0;

function enrolFailure(username: string, step: string, status: number, text: string): Error {
  return new Error(`authenticator enrolment of ${username} failed at ${step}: ${status} ${text}`);
}

async function enrolThroughApi(user: { username: string; token: string }): Promise<{ secret: string; backupCodes: string[] }> {
  const start = await raw({ method: "POST", path: "/api/v1/me/authenticator/enrol", token: user.token, body: JSON.stringify({}) });
  const secret = (start.json as { secret?: string } | undefined)?.secret;
  if (start.status !== 200 || !secret) throw enrolFailure(user.username, "enrol", start.status, start.text);
  const confirm = await raw({ method: "POST", path: "/api/v1/me/authenticator/enrol/confirm", token: user.token, body: JSON.stringify({ code: totpNow(secret) }) });
  const backupCodes = (confirm.json as { backupCodes?: string[] } | undefined)?.backupCodes;
  if (confirm.status !== 200 || !Array.isArray(backupCodes)) throw enrolFailure(user.username, "enrol/confirm", confirm.status, confirm.text);
  return { secret, backupCodes };
}

/**
 * Creates one dummy user per spec entry (the first `enrol: true` ones are enrolled through the API),
 * runs `fn` with them keyed by `key`, and deletes every user afterwards, whatever happens.
 */
export async function withAuthenticatorUsers<K extends string, T>(
  spec: Array<{ key: K; enrol: boolean }>,
  fn: (users: Record<K, AuthUser>) => Promise<T>,
): Promise<T> {
  const keys = new Set<string>();
  for (const entry of spec) {
    if (keys.has(entry.key)) throw new Error(`duplicate key in the authenticator user spec: ${entry.key}`);
    keys.add(entry.key);
  }
  counter += 1;
  const tag = `sitauth${Date.now().toString(36)}${counter}${randomBytes(2).toString("hex")}`;
  return withThrowawayUsers(spec.length, tag, async (created) => {
    const users: Record<string, AuthUser> = {};
    for (const [index, entry] of spec.entries()) {
      const base = must(created[index], `throwaway user ${index}`);
      let secret: string | null = null;
      let backupCodes: string[] = [];
      if (entry.enrol) ({ secret, backupCodes } = await enrolThroughApi(base));
      const user: AuthUser = {
        id: base.id,
        username: base.username,
        password: base.password,
        secret,
        backupCodes,
        token: base.token,
        code(stepOffset = 0) {
          if (!user.secret) throw new Error(`${user.username} has no authenticator, so there is no code to compute`);
          return totpNow(user.secret, Date.now(), stepOffset);
        },
        async signIn(extra: SignInExtra = {}) {
          const body: Record<string, string> = { username: user.username, password: extra.password ?? user.password };
          const code = extra.code ?? (user.secret && extra.backupCode === undefined ? user.code() : undefined);
          if (code !== undefined) body.code = code;
          if (extra.backupCode !== undefined) body.backupCode = extra.backupCode;
          const res = await raw({ method: "POST", path: "/api/v1/session/login", body: JSON.stringify(body) });
          return { status: res.status, json: res.json as SignInJson | undefined };
        },
      };
      users[entry.key] = user;
    }
    return fn(users as Record<K, AuthUser>);
  });
}

/** Switches the administrator's "Require authenticator" setting (Configuration). Use withRequire in a case so Off comes back. */
export async function setRequire(value: "on" | "off"): Promise<void> {
  const res = await raw({ method: "PATCH", path: "/api/v1/settings/authenticator", token: await adminToken(), body: JSON.stringify({ require: value }) });
  if (res.status !== 200) throw new Error(`setting require=${value} failed: ${res.status} ${res.text}`);
}

/** Puts the switch back to Off, retrying through a refused session, a 429 and the second sign-in step (sit/lib/requireOff.ts). */
export function putRequireOff(): Promise<void> {
  return restoreRequireOff({
    patchOff: async (token) => {
      const res = await raw({ method: "PATCH", path: "/api/v1/settings/authenticator", token, body: JSON.stringify({ require: "off" }) });
      return { status: res.status, json: res.json, retryAfterSeconds: Number(res.headers.get("retry-after")) || undefined };
    },
    signInAdmin: async (backupCode) => {
      const body: Record<string, string> = { username: ENV.username, password: ENV.password };
      if (backupCode !== undefined) body.backupCode = backupCode;
      const res = await raw({ method: "POST", path: "/api/v1/session/login", body: JSON.stringify(body) });
      return { status: res.status, json: res.json };
    },
    cachedToken: () => adminToken(),
    dropCachedToken: forgetAdminToken,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
}

/**
 * Runs `fn` with the requirement set to `value`, and puts it back to Off afterwards, even when `fn` throws.
 * The switch is tenant-wide, so the engine runs every case file that uses it alone on its environment
 * (apps/api/src/tenant-wide-cases.ts); the reset retries until the switch is really Off.
 */
export async function withRequire<T>(value: "on" | "off", fn: () => Promise<T>): Promise<T> {
  try {
    await setRequire(value);
    return await fn();
  } finally {
    await putRequireOff();
  }
}
