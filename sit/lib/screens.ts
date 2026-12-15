// Copyright (c) 2026 GAVRIQ Labs Global. All rights reserved. Proprietary; see LICENSE.
// Screens are served only to a signed-in browser (KAN-2769). Cases that read a screen's HTML or headers over plain
// HTTP use screenFetch, which carries the suite operator's page pass and nothing else; API calls are unaffected.
import { ENV } from "./env.ts";

let pass: Promise<string> | null = null;

/** The `sbe_page` cookie pair of the suite's operator, signing in once per test process. Empty on a build without it. */
export function pagePass(): Promise<string> {
  return (pass ??= (async () => {
    const res = await fetch(`${ENV.apiBase}/api/v1/session/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-sbe-client": "browser" },
      body: JSON.stringify({ username: ENV.username, password: ENV.password }),
      signal: AbortSignal.timeout(ENV.requestTimeoutMs),
    });
    if (!res.ok) throw new Error(`screen sign-in failed for ${ENV.username}: ${res.status}`);
    // Only the page pass, never the session cookie: a screen check must stay a screen check.
    return res.headers.getSetCookie().map((c) => c.split(";")[0]!).filter((c) => c.startsWith("sbe_page=")).join("; ");
  })());
}

/** fetch for a screen of the web console, as the signed-in operator's browser would request it. */
export async function screenFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const cookie = await pagePass();
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  return fetch(url, { ...init, headers });
}
