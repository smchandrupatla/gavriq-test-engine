// KAN-2442: an administrator-created (or administrator-reset) account holds a temporary password,
// and the API lets its token reach only GET /session/me, POST /session/change-password and
// POST /session/logout until the password is changed. A case that creates a user to exercise some
// other feature signs in, then calls acceptTemporaryPassword() to finish the forced change (the
// same thing the console's forced-password card does) and uses the password it returns from then on.
import { ENV } from "./env.ts";

/** The password a throwaway account moves to: the temporary one plus a suffix, so it differs, is long enough, and stays derivable. */
export function chosenPasswordFor(temporaryPassword: string): string {
  return `${temporaryPassword}-Chosen#7`;
}

export async function acceptTemporaryPassword(input: {
  token: string;
  temporaryPassword: string;
  /** Defaults to ENV.apiBase. */
  apiBase?: string;
}): Promise<{ token: string; password: string }> {
  const password = chosenPasswordFor(input.temporaryPassword);
  const res = await fetch(`${input.apiBase ?? ENV.apiBase}/api/v1/session/change-password`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${input.token}` },
    body: JSON.stringify({ newPassword: password }),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  if (res.status !== 200) throw new Error(`forced password change failed: ${res.status} ${await res.text()}`);
  // The token that made the change stays valid (every other session of the user is revoked).
  return { token: input.token, password };
}

/** Signs in with the temporary password and finishes the forced change in one step. */
export async function signInAndAcceptTemporaryPassword(input: {
  username: string;
  temporaryPassword: string;
  apiBase?: string;
}): Promise<{ token: string; password: string }> {
  const apiBase = input.apiBase ?? ENV.apiBase;
  const login = await fetch(`${apiBase}/api/v1/session/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: input.username, password: input.temporaryPassword }),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  if (login.status !== 200) throw new Error(`sign in ${input.username} failed: ${login.status} ${await login.text()}`);
  const { token } = (await login.json()) as { token: string };
  return acceptTemporaryPassword({ token, temporaryPassword: input.temporaryPassword, apiBase });
}
