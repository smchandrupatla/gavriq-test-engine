/**
 * Which accounts a test worker may change the password of.
 *
 * The browser runner's sign_in step completes the forced "choose a new password" card when a sign-in lands on it. That is
 * right for the accounts the workers own (te-worker-user-N, te-worker-admin-N, created for the workers and used by nobody
 * else) and wrong for everyone else's: on 2026-12-15 the runner met the card on the built-in `admin` after a demo
 * re-seed, set `<password>-Reset1!`, and the owner was locked out of their own administrator account without knowing
 * why. Used by playwright.ts before it types a new password.
 */
const WORKER_OWNED = /^te-worker-(user|admin)-\d+$/i;

/** True only for an account created for the test workers; false for the built-in admin, the demo operator and any person's account. */
export function workerMayChangePasswordOf(username: string): boolean {
  return WORKER_OWNED.test(String(username || '').trim());
}

/** The failure a sign_in step reports instead of changing a password the worker does not own. */
export function passwordChangeRefusal(username: string): string {
  return `'${username}' is asked to choose a new password before it can sign in. The test runner changes the password only of accounts made for the workers (te-worker-user-N, te-worker-admin-N), never the built-in administrator's or a person's. Change it by hand, or point the workers at a dedicated account.`;
}
