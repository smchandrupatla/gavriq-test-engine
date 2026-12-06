/**
 * KAN-2451 T10 / KAN-2452 (UC-sessionLogin, UC-authenticator): the sign-in and sign-up screens as a person sees them,
 * driven in a real browser (Selenium) against the deployed web tier.
 *
 *  SCR01  the sign-in page: three stacked, equal-width fields, a small brand label, no help button, no signed-out
 *         message on a plain visit, "Forgot password?" and "Create an account" as quiet links
 *  SCR02  "Show password" sits in the password label row, is off by default and toggles the field
 *  SCR03  "Use a backup code instead" swaps the code field for a backup-code field of the same width, and back
 *  SCR04  a wrong code and a wrong password give the same single message, and the signed-out note shows only after
 *         signing out
 *  SCR05  an enrolled dummy user signs in with username, password and code on the one page and reaches the console;
 *         no secret is written to the browser's storage
 *  SCR06  "Require authenticator" On: a user with no authenticator is taken to the set-up screen (QR drawn by the
 *         product, no external image), confirms a code, saves the backup codes and reaches the console
 *  SCR07  "Require authenticator" On: sign-up is three steps (details, authenticator, backup codes) and the account
 *         exists only after the last one
 *  SCR08  My profile: the "Authenticator and backup codes" section shows the signed-in administrator's state
 *  SCR09  Users: the Authenticator column shows On for an enrolled dummy user and Not set up for another, and the
 *         Authenticator dialog leads to the Reset dialog, which asks for a reason and resets nothing until it is sent
 *
 * Every user comes from the authenticator fixture (sit/lib/authenticatorFixture.ts): created through the admin API,
 * enrolled through the real routes, deleted in a finally. The sign-up case removes the account it created.
 * Selenium is optional on a stack: with none reachable every case skips and says why (the Test Engine counts that as
 * skipped, not passed). The API halves of the same flows are 188 and 189; the throttle is proved in unit tests, never
 * live, because the per-address limit is shared by the whole run.
 *
 * The Test Engine catalogue lists cases by scanning for calls of test with a quoted name, so every name is literal.
 */
import { must } from "../lib/must.ts";
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { ENV } from "../lib/env.ts";
import { withAuthenticatorUsers, withRequire, type AuthUser } from "../lib/authenticatorFixture.ts";
import { totpNow } from "../lib/totp.ts";
import {
  click, saveShot, sharedBrowser, text, typeInto, waitFor, waitVisible,
} from "../lib/selenium/flow.mjs";
import { apiJson, cleanup, ensureSignedIn, tenantId } from "../lib/selenium/user-management.mjs";

const GENERIC = "Username, password or code is incorrect.";
const browser = sharedBrowser();
const opened: Array<() => Promise<void>> = [];
const made: string[] = [];

after(async () => {
  for (const close of opened.splice(0)) await close().catch(() => {});
  await browser.close();
  if (made.length) {
    const left = await cleanup(await tenantId(), made);
    assert.deepEqual(left, [], `sign-up accounts could not be removed: ${left.join(", ")}`);
  }
});

type Sess = Awaited<ReturnType<typeof browser.fresh>>["sess"];
const slow = (fn: () => unknown, message: string) => waitFor(fn, { timeout: 30000, message });

/** A new, signed-out browser on the sign-in page. */
async function signInPage(query = ""): Promise<Sess> {
  const { sess, close } = await browser.fresh();
  opened.push(close);
  await sess.go(`${ENV.webBase}/${query}`);
  await waitVisible(sess, "#gate:not(.hidden) #login", { timeout: 30000 });
  return sess;
}

async function widthOf(sess: Sess, css: string): Promise<number> {
  return sess.exec("const e=document.querySelector(arguments[0]);return e?Math.round(e.getBoundingClientRect().width):-1;", [css]);
}
async function shown(sess: Sess, css: string): Promise<boolean> {
  return sess.exec("const e=document.querySelector(arguments[0]);if(!e)return false;const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';", [css]);
}
async function consoleOpen(sess: Sess): Promise<boolean> {
  return sess.exec("const c=document.getElementById('console-root');return !!c&&!c.classList.contains('hidden');");
}

/** Skips (and records why) when no browser is reachable; otherwise runs the body. */
async function scenario(t: TestContext, name: string, body: () => Promise<void>) {
  if (!(await browser.available(name))) { t.skip(browser.reason); return; }
  await body();
}

/** Screenshot helper for a failing step, then rethrow. */
async function shotOnFail<T>(sess: Sess, name: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (error) { await saveShot(sess, `authenticator-screens-${name}`).catch(() => {}); throw error; }
}

test("SCR01 sign-in page: three stacked equal-width fields, small brand label, no help button, quiet links", async (t) => {
  await scenario(t, "SCR01", async () => {
    const sess = await signInPage();
    await shotOnFail(sess, "SCR01", async () => {
      const [u, p, c] = [await widthOf(sess, "#username"), await widthOf(sess, "#password"), await widthOf(sess, "#signin-code")];
      assert.ok(u > 200, `the username field has a real width (${u})`);
      assert.equal(p, u, "the password field is as wide as the username field");
      assert.equal(c, u, "the authentication code field is as wide as the username field");
      const tops: number[] = await sess.exec("return ['username','password','signin-code'].map(i=>Math.round(document.getElementById(i).getBoundingClientRect().top));");
      assert.ok(must(tops[0], "tops[0]") < must(tops[1], "tops[1]") && must(tops[1], "tops[1]") < must(tops[2], "tops[2]"), `the three fields are stacked top to bottom (${tops.join(", ")})`);
      assert.equal(await shown(sess, "#signin-backup-field"), false, "the backup-code field is not shown until asked for");
      assert.equal(await text(sess, "#login"), "Sign in");
      const brand = await sess.exec("const b=document.querySelector('.gq-brandbar');return b?{text:b.textContent.trim(),icon:!!b.querySelector('svg,img')}:null;");
      assert.ok(brand, "a brand label is on top of the card");
      assert.match(brand.text, /Sand Bench Enterprise/);
      assert.equal(brand.icon, true, "the brand label carries the brand icon");
      // KAN-2452: no help button and no help drawer while the gate shows, and the "?" shortcut does nothing.
      assert.equal(await shown(sess, "#sbe-help-nav"), false, "no help button on the sign-in gate");
      await sess.exec("document.dispatchEvent(new KeyboardEvent('keydown',{key:'?',bubbles:true}));");
      assert.equal(await shown(sess, "#sbe-help-drawer"), false, "the help drawer does not open on the sign-in gate");
      assert.equal(await shown(sess, "#signed-out-note"), false, "no signed-out message on a plain visit");
      assert.equal(await shown(sess, "#forgot-password-link"), true);
      assert.equal(await shown(sess, "#signup-link"), true);
    });
  });
});

test("SCR02 the Show password control is in the password label row, off by default, and toggles the field", async (t) => {
  await scenario(t, "SCR02", async () => {
    const sess = await signInPage();
    await shotOnFail(sess, "SCR02", async () => {
      assert.equal(await sess.exec("return document.getElementById('password').type;"), "password", "the password is hidden by default");
      const rows = await sess.exec("const l=document.querySelector(\"label[for='password']\"),b=document.getElementById('password-reveal');if(!l||!b)return null;const a=l.getBoundingClientRect(),c=b.getBoundingClientRect();return {labelTop:Math.round(a.top),buttonTop:Math.round(c.top),labelBottom:Math.round(a.bottom),inputTop:Math.round(document.getElementById('password').getBoundingClientRect().top)};");
      assert.ok(rows, "the label and the control exist");
      assert.ok(Math.abs(rows.labelTop - rows.buttonTop) <= 6, `the control is on the label's row (${JSON.stringify(rows)})`);
      assert.ok(rows.buttonTop < rows.inputTop, "the control is above the field, not inside it");
      await typeInto(sess, "#password", "Not-a-real-Password-1");
      await click(sess, "#password-reveal");
      assert.equal(await sess.exec("return document.getElementById('password').type;"), "text");
      assert.equal(await text(sess, "#password-reveal"), "Hide");
      await click(sess, "#password-reveal");
      assert.equal(await sess.exec("return document.getElementById('password').type;"), "password");
      assert.equal(await text(sess, "#password-reveal"), "Show");
    });
  });
});

test("SCR03 Use a backup code instead swaps the code field for a backup-code field of the same width, and back", async (t) => {
  await scenario(t, "SCR03", async () => {
    const sess = await signInPage();
    await shotOnFail(sess, "SCR03", async () => {
      const width = await widthOf(sess, "#signin-code");
      await click(sess, "#use-backup-code");
      await waitVisible(sess, "#signin-backup-code");
      assert.equal(await shown(sess, "#signin-code"), false, "the authentication code field is replaced");
      assert.equal(await widthOf(sess, "#signin-backup-code"), width, "the backup-code field has the same width");
      assert.equal(await shown(sess, "#use-app-code"), true, "a way back to the app code is offered");
      await click(sess, "#use-app-code");
      await waitVisible(sess, "#signin-code");
      assert.equal(await shown(sess, "#signin-backup-field"), false);
      assert.equal(await widthOf(sess, "#signin-code"), width);
    });
  });
});

test("SCR04 a wrong code and a wrong password give the same message, and the signed-out note shows only after signing out", async (t) => {
  await scenario(t, "SCR04", async () => {
    await withAuthenticatorUsers([{ key: "a", enrol: true }], async (u) => {
      const sess = await signInPage();
      await shotOnFail(sess, "SCR04", async () => {
        const attempt = async (user: AuthUser, password: string, code: string) => {
          await typeInto(sess, "#username", user.username);
          await typeInto(sess, "#password", password);
          await typeInto(sess, "#signin-code", code);
          await sess.exec("document.getElementById('login-err').textContent='';");
          await click(sess, "#login");
          await slow(async () => (await text(sess, "#login-err")).length > 0, "the sign-in error");
          return text(sess, "#login-err");
        };
        const wrongCode = await attempt(u.a, u.a.password, "000000");
        assert.equal(wrongCode, GENERIC);
        // The very same words for a wrong password, so the page never says which part was wrong.
        await slow(async () => !(await sess.exec("return document.getElementById('login').disabled;")), "the button to come back");
        const wrongPassword = await attempt(u.a, `${u.a.password}-wrong`, u.a.code(1));
        assert.equal(wrongPassword, GENERIC);
        assert.equal(await sess.exec("return document.getElementById('password').type;"), "password");
        assert.equal(await consoleOpen(sess), false, "no session was opened");
      });
      const out = await signInPage("?signedOut=1");
      assert.equal(await shown(out, "#signed-out-note"), true, "the small signed-out line shows after signing out");
      assert.equal(await text(out, "#signed-out-note"), "You have been signed out.");
    });
  });
});

test("SCR05 an enrolled user signs in on the one page and reaches the console, with nothing secret kept in storage", async (t) => {
  await scenario(t, "SCR05", async () => {
    await withAuthenticatorUsers([{ key: "a", enrol: true }], async (u) => {
      const user = u.a;
      const sess = await signInPage();
      await shotOnFail(sess, "SCR05", async () => {
        await typeInto(sess, "#username", user.username);
        await typeInto(sess, "#password", user.password);
        // The fixture's own enrolment used the current step; the next step's code is accepted (window +/- one step).
        await typeInto(sess, "#signin-code", user.code(1));
        await click(sess, "#login");
        await slow(() => consoleOpen(sess), "the console to open");
        const dump: string = await sess.exec("const o=[];for(const s of [localStorage,sessionStorage])for(let i=0;i<s.length;i++)o.push(s.key(i)+'='+s.getItem(s.key(i)));return o.join('\\n');");
        assert.ok(!dump.includes(user.password), "the password is not in the browser's storage");
        assert.ok(!dump.includes(user.code(1)) && !dump.includes(user.code()), "the code is not in the browser's storage");
        for (const backup of user.backupCodes) assert.ok(!dump.includes(backup), "no backup code is in the browser's storage");
        const left = await sess.exec("return ['password','signin-code','signin-backup-code'].map(i=>{const e=document.getElementById(i);return e?e.value:'';});");
        assert.deepEqual(left, ["", "", ""], "the password and code fields are emptied once the session starts");
      });
    });
  });
});

test("SCR06 Require authenticator On: a user with no authenticator sets one up on the screen and reaches the console", async (t) => {
  await scenario(t, "SCR06", async () => {
    await withAuthenticatorUsers([{ key: "plain", enrol: false }], async (u) => {
      const user = u.plain;
      await withRequire("on", async () => {
        const sess = await signInPage();
        await shotOnFail(sess, "SCR06", async () => {
          await typeInto(sess, "#username", user.username);
          await typeInto(sess, "#password", user.password);
          await click(sess, "#login");
          await waitVisible(sess, "#enrol-card:not(.hidden) #enrol-qr svg", { timeout: 30000 });
          assert.equal(await sess.exec("return document.querySelectorAll('#enrol-card img').length;"), 0, "the QR code is drawn by the product, not fetched from another site");
          assert.equal(await shown(sess, "#sbe-help-nav"), false, "no help button on the set-up screen either");
          const key = String(await text(sess, "#enrol-key")).replace(/\s+/g, "");
          assert.match(key, /^[A-Z2-7]{16,}$/, "the key to type by hand is shown");
          assert.equal(await widthOf(sess, "#enrol-code") > 200, true);
          await typeInto(sess, "#enrol-code", totpNow(key));
          await click(sess, "#enrol-confirm");
          await waitVisible(sess, "#enrol-codes:not(.hidden)", { timeout: 30000 });
          const codes: number = await sess.exec("return document.querySelectorAll('#enrol-codes-panel .ab-codes li').length;");
          assert.equal(codes, 8, "eight backup codes are shown once");
          assert.equal(await consoleOpen(sess), false, "no session before the codes are saved");
          await click(sess, "#ab-saved-codes");
          await click(sess, "#enrol-codes-panel .opsc-btn.primary");
          await slow(() => consoleOpen(sess), "the console to open after saving the backup codes");
        });
      });
    });
  });
});

test("SCR07 Require authenticator On: sign-up is details, authenticator, backup codes, and the account exists only after the last", async (t) => {
  await scenario(t, "SCR07", async () => {
    await withRequire("on", async () => {
      const tid = await tenantId();
      const sess = await signInPage();
      const name = `sitscr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      made.push(name);
      const exists = async () => {
        const res = await apiJson(`/api/v1/admin/tenants/${tid}/users`);
        return ((res.body as { data?: Array<{ username: string }> }).data ?? []).some((x) => x.username === name);
      };
      await shotOnFail(sess, "SCR07", async () => {
        await click(sess, "#signup-link");
        await slow(() => sess.exec("return ['signup-step-invite','signup-step-details'].some(i=>{const e=document.getElementById(i);return !!e&&!e.classList.contains('hidden');});"), "the first sign-up step");
        if (await shown(sess, "#signup-step-invite")) {
          const invite = await apiJson(`/api/v1/admin/tenants/${tid}/signup-invites`, { method: "POST", body: "{}" });
          assert.equal(invite.status, 200, "an invite can be made");
          await typeInto(sess, "#signup-invite", String((invite.body as { token?: string }).token));
          await click(sess, "#signup-invite-continue");
        }
        await waitVisible(sess, "#signup-step-details:not(.hidden)");
        const widths = [] as number[];
        for (const id of ["signup-username", "signup-email", "signup-password", "signup-question", "signup-answer"]) widths.push(await widthOf(sess, `#${id}`));
        assert.ok(widths.every((w) => w === widths[0] && w > 200), `the sign-up fields are equal width (${widths.join(", ")})`);
        await typeInto(sess, "#signup-username", name);
        await typeInto(sess, "#signup-email", `${name}@example.invalid`);
        await typeInto(sess, "#signup-password", "Granite-Harbour-Scr7-9!");
        await typeInto(sess, "#signup-question", "Which stack?");
        await typeInto(sess, "#signup-answer", "Granite harbour");
        await click(sess, "#signup-submit");
        await waitVisible(sess, "#signup-step-scan:not(.hidden) #signup-qr svg", { timeout: 30000 });
        assert.equal(await sess.exec("return document.querySelectorAll('#signup-card img').length;"), 0, "no external image on the sign-up screen");
        assert.equal(await exists(), false, "no account exists while the authenticator is being set up");
        const key = String(await text(sess, "#signup-key")).replace(/\s+/g, "");
        await typeInto(sess, "#signup-code", totpNow(key));
        await click(sess, "#signup-confirm");
        await waitVisible(sess, "#signup-step-codes:not(.hidden)", { timeout: 30000 });
        assert.equal(await sess.exec("return document.querySelectorAll('#signup-codes-panel .ab-codes li').length;"), 8);
        assert.equal(await exists(), false, "still no account before the last step");
        await click(sess, "#ab-saved-codes");
        await click(sess, "#signup-codes-panel .opsc-btn.primary");
        await waitVisible(sess, "#signup-step-done:not(.hidden)", { timeout: 30000 });
        assert.equal(await exists(), true, "the account exists after the last step");
      });
    });
  });
});

test("SCR08 My profile shows the Authenticator and backup codes section for the signed-in administrator", async (t) => {
  await scenario(t, "SCR08", async () => {
    const sess = await browser.open("/my-profile.html");
    await shotOnFail(sess, "SCR08", async () => {
      await ensureSignedIn(sess);
      await browser.open("/my-profile.html");
      await waitVisible(sess, "#mp-authenticator", { timeout: 30000 });
      assert.match(await text(sess, "#mp-authenticator-title"), /Authenticator and backup codes/);
      await slow(async () => !/^Loading/.test(String(await text(sess, "#mp-authenticator-status"))) || (await shown(sess, "#mp-authenticator-body")), "the section to finish loading");
      assert.equal(await shown(sess, "#mp-ab-standing"), true, "the built-in administrator sees the standing backup code section");
      assert.equal(await sess.exec("return document.querySelectorAll('#mp-authenticator img').length;"), 0, "no external image in the section");
    });
  });
});

test("SCR09 Users: the Authenticator column, the Authenticator dialog and the Reset dialog for an enrolled dummy user", async (t) => {
  await scenario(t, "SCR09", async () => {
    await withAuthenticatorUsers([{ key: "on", enrol: true }, { key: "off", enrol: false }], async (u) => {
      const sess = await browser.open("/user-management.html");
      await shotOnFail(sess, "SCR09", async () => {
        await ensureSignedIn(sess);
        await browser.open("/user-management.html");
        await waitVisible(sess, "#ta-card", { timeout: 30000 });
        const state = (user: AuthUser) => sess.exec("const r=document.querySelector(\"#ta-rows tr[data-user='\"+arguments[0]+\"'] td[data-authenticator]\");return r?r.textContent.trim():null;", [user.username]);
        const on = u.on, off = u.off;
        await typeInto(sess, "#ta-search", on.username.slice(0, -3));
        await slow(async () => (await state(on)) !== null && (await state(off)) !== null, "both dummy users in the list");
        assert.match(String(await state(on)), /On/, "an enrolled user shows On");
        assert.match(String(await state(off)), /Not set up|Off|Not/i, "a user with no authenticator does not show On");
        await sess.exec("const r=document.querySelector(\"#ta-rows tr[data-user='\"+arguments[0]+\"']\");[...r.querySelectorAll('button')].find(b=>b.textContent.trim()==='Authenticator').click();", [on.username]);
        await waitVisible(sess, "#ta-auth-dialog");
        await slow(async () => /Authenticator app/.test(String(await text(sess, "#ta-auth-rows"))), "the status rows");
        const dialogText = String(await text(sess, "#ta-auth-dialog"));
        assert.ok(!dialogText.includes(String(on.secret)), "the dialog never shows the key");
        for (const code of on.backupCodes) assert.ok(!dialogText.includes(code), "the dialog never shows a backup code");
        await click(sess, "#ta-auth-reset-open");
        await waitVisible(sess, "#ta-auth-reset-dialog");
        assert.match(String(await text(sess, "#ta-auth-reset-title")), new RegExp(`Reset authenticator for ${on.username.replace(/\./g, "\\.")}`));
        // Without a reason nothing is reset.
        await click(sess, "#ta-auth-reset-save");
        await slow(async () => (await shown(sess, "#ta-auth-reason")) && (await sess.exec("return document.getElementById('ta-auth-reset-dialog').open;")), "the dialog to stay open without a reason");
        const status = await apiJson(`/api/v1/users/${on.id}/authenticator`);
        assert.equal((status.body as { enrolled?: boolean; data?: { enrolled?: boolean } }).data?.enrolled ?? (status.body as { enrolled?: boolean }).enrolled, true, "still enrolled: no reset happened");
        await click(sess, "#ta-auth-reset-cancel");
      });
    });
  });
});
