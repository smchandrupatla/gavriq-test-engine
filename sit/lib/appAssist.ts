// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// App Assist needs a sign-in (KAN-2771). Cases sign in once per test process as the suite operator and reuse the
// session cookie, so what they check behind the door is what a person signed in would see.
import type { Page } from "playwright";
import { ENV } from "./env.ts";

let session: Promise<string> | null = null;

/** One sign-in. Empty against a build that has no sign-in screen; undefined when the portal could not reach the API. */
async function signIn(): Promise<string | undefined> {
  const res = await fetch(`${ENV.appAssistBase}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: ENV.username, password: ENV.password }).toString(),
    signal: AbortSignal.timeout(Math.max(ENV.requestTimeoutMs, 90_000)),
  });
  const cookie = (res.headers.get("set-cookie") || "").split(";")[0] || "";
  if (res.status === 303 && cookie) return cookie;
  if (res.status === 404) return "";
  // 502 is "the API did not answer in time" and 429 is "too many attempts just now": both pass with a short wait.
  if (res.status === 502 || res.status === 429) return undefined;
  throw new Error(`App Assist sign-in failed for ${ENV.username}: ${res.status}`);
}

async function signInPatiently(): Promise<string> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const cookie = await signIn();
    if (cookie !== undefined) return cookie;
    await new Promise((done) => setTimeout(done, attempt * 3000));
  }
  throw new Error(`App Assist sign-in failed for ${ENV.username}: the portal could not complete it in four attempts`);
}

/** The `aa_session` cookie pair of the suite's operator. Empty against a build that has no sign-in screen. */
export function appAssistCookie(): Promise<string> {
  // A failed sign-in is not remembered: the next caller tries again instead of failing with the first one's error.
  session ??= signInPatiently().catch((error) => {
    session = null;
    throw error;
  });
  return session;
}

/** fetch against App Assist as the signed-in operator. */
export async function appAssistFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const cookie = await appAssistCookie();
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  return fetch(url, { ...init, headers });
}

/** Signs a Playwright page's browser context in to App Assist, before its first visit. */
export async function signInToAppAssist(page: Page): Promise<void> {
  const cookie = await appAssistCookie();
  const at = cookie.indexOf("=");
  if (at > 0) await page.context().addCookies([{ name: cookie.slice(0, at), value: cookie.slice(at + 1), url: ENV.appAssistBase }]);
}
