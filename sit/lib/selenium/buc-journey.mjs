// Shared journey()/step() runner for the business-use-case acceptance cases (sit/cases/110-114),
// following sit/cases/72-selenium-business-e2e.sit.ts's own pattern (named steps, a screenshot on
// failure, a message prefixed with the failing step's label) as one reusable helper instead of
// five near-identical copies.
import { ENV } from "../env.ts";
import { saveShot } from "./flow.mjs";

/**
 * Signs a fresh, unauthenticated WebDriver session into the console as a specific username/
 * password, independent of sharedBrowser()'s one cached ENV.username session -- for proving
 * tenant isolation (sit/cases/113-*), where two real, separate signed-in sessions are the point.
 * Mirrors console.mjs's enterConsole() gate-filling, with explicit credentials instead of ENV's.
 */
export async function signInAs(sess, { username, password }) {
  await sess.go(`${ENV.webBase}/`);
  await new Promise((r) => setTimeout(r, 1500));
  const user = await sess.find("css selector", "#gate:not(.hidden) #username");
  if (user) {
    await sess.clear(user);
    await sess.type(user, username);
    const pass = await sess.find("css selector", "#gate:not(.hidden) #password");
    await sess.clear(pass);
    await sess.type(pass, password);
    const login = await sess.find("css selector", "#gate:not(.hidden) #login");
    await sess.click(login);
  }
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar")) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`console did not mount after signing in as ${username}`);
}

/** Opens `path` in an already-signed-in session (token lives in this tab's sessionStorage). */
export async function openAs(sess, path) {
  try { await sess.dismissAlert(); } catch { /* no dialog open */ }
  await sess.go(path.startsWith("http") ? path : `${ENV.webBase}${path}`);
}

/** Prefixes an error's message with the step label, tolerating an error whose `message` is a
 *  getter-only property (seen from some WebDriver/AbortSignal failures) by wrapping instead of
 *  mutating in that case. */
function prefixed(error, label) {
  const err = error instanceof Error ? error : new Error(String(error));
  try { err.message = `[step: ${label}] ${err.message}`; return err; }
  catch { const wrapped = new Error(`[step: ${label}] ${err.message}`); wrapped.stack = err.stack; wrapped.cause = err; return wrapped; }
}

/**
 * Runs named steps so a failure says which step of the journey broke, with a screenshot.
 * `browser` is a sharedBrowser() instance; `prefix` namespaces screenshot file names (e.g.
 * "buc11"); `name` is this journey's own short tag (e.g. "j1").
 */
/** Rule Bench's "Create new rule" page offers to restore an auto-saved draft tied to the
 *  signed-in account -- real, server-side state, not test pollution, so it can legitimately be
 *  sitting there from an earlier incomplete visit (this agent's own prior run, another
 *  concurrent SIT session on the same admin account, or a human). It covers part of the form
 *  and the wizard's own page objects (work-items.mjs's rwOpen()) don't know about it, so a
 *  fresh visit needs it cleared first. Discards (not just dismisses) so it does not keep
 *  reappearing on every subsequent open in this run or a later one. */
export async function clearStrayDraftBanner(sess) {
  const found = await sess.exec(
    "const t=document.body.innerText||'';if(!t.includes('You have a draft')) return false;" +
    "const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Discard');" +
    "if(!b) return false; b.click(); return true;"
  );
  if (found) await new Promise((resolve) => setTimeout(resolve, 400));
  return Boolean(found);
}

export function makeJourney(browser, prefix) {
  return async function journey(name, body, t) {
    if (!(await browser.available(`${prefix}-${name}`))) { t.skip(browser.reason); return; }
    let current = "start";
    const step = async (label, fn) => {
      current = label;
      try { return await fn(); }
      catch (error) {
        const sess = await browser.signedIn();
        await saveShot(sess, `${prefix}-${name}-${label.replace(/\W+/g, "-")}`);
        throw prefixed(error, label);
      }
    };
    try { await body(step); }
    catch (error) { throw /\[step:/.test(error?.message || "") ? error : prefixed(error, current); }
  };
}
