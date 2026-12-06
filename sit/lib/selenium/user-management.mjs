// Helpers for the user-management GUI cases (180-*, 180b-*): users made and removed through the
// API so each case owns its data, plus the small page readers the cases share. KAN-2408 / KAN-2396.
//
// Every user made here carries a unique tag and is deleted again by cleanup(); a case never
// relies on a user another case (or another run) left behind.
import { ENV } from "../env.ts";
import { sleep, uniqueName, waitFor } from "./flow.mjs";

export { sleep, uniqueName, waitFor };

// The administrator API token. sit/lib/client.ts caches one for the whole SIT run, but a user may hold
// only a few live sessions (SESSION_MAX_PER_USER, default 5) and each browser sign-in ends the oldest,
// so a token cached before the browser opened can be ended under a long case. This signs in again on a 401.
let adminToken = null;
async function adminLogin() {
  const res = await fetch(`${ENV.apiBase}/api/v1/session/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenantSlug: ENV.tenantSlug, username: ENV.username, password: ENV.password }),
    signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  if (!res.ok) throw new Error(`SIT login failed for ${ENV.username}: ${res.status}`);
  return (await res.json()).token;
}

/** Calls the API as the SIT administrator; signs in again once if the token was ended. */
export async function apiJson(path, init = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    adminToken ||= await adminLogin();
    const res = await fetch(`${ENV.apiBase}${path}`, {
      ...init,
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}`, ...(init.headers || {}) },
      signal: init.signal ?? AbortSignal.timeout(ENV.requestTimeoutMs),
    });
    if (res.status === 401 && attempt === 0) { adminToken = null; continue; }
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
  throw new Error("unreachable");
}

/** The tenant the SIT operator administers (its own tenant, else the first listed). */
export async function tenantId() {
  const res = await apiJson("/api/v1/admin/tenants");
  if (res.status !== 200) throw new Error(`could not list tenants: ${res.status}`);
  const rows = res.body.data || [];
  const own = rows.find((t) => t.slug === ENV.tenantSlug) || rows[0];
  if (!own) throw new Error("no tenant to administer");
  return own.id;
}

export async function listUsers(tid) {
  const res = await apiJson(`/api/v1/admin/tenants/${tid}/users`);
  if (res.status !== 200) throw new Error(`could not list users: ${res.status}`);
  return res.body.data || [];
}

export async function userNamed(tid, username) {
  return (await listUsers(tid)).find((u) => u.username === username) || null;
}

/** The password every fixture user gets: long enough for the password policy and unique per tag. */
export const fixturePassword = (tag) => `Initial-${tag}-Password`;

/**
 * Creates a user through the API. Returns { id, etag, username, displayName, password }.
 * The caller passes the shared `made` list so cleanup() can remove it whatever happens.
 */
export async function makeUser(tid, made, tag, suffix) {
  const username = `${tag}.${suffix}`;
  const password = fixturePassword(tag);
  const res = await apiJson(`/api/v1/admin/tenants/${tid}/users`, {
    method: "POST",
    body: JSON.stringify({
      username, displayName: `SIT ${tag} ${suffix}`, email: `${tag}.${suffix}@example.invalid`, password,
      securityQuestion: "What is the SIT marker?", securityAnswer: tag,
    }),
  });
  if (res.status !== 201) throw new Error(`could not create fixture user ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  made.push(username);
  return { id: res.body.id, etag: res.body.etag, username, displayName: `SIT ${tag} ${suffix}`, password };
}

/** Sets a user's status (active / suspended) through the API; returns the new etag. */
export async function setUserStatus(tid, user, status) {
  const row = await userNamed(tid, user.username);
  const res = await apiJson(`/api/v1/admin/tenants/${tid}/users/${user.id}`, {
    method: "PATCH", body: JSON.stringify({ status }), headers: { "if-match": row.etag },
  });
  if (res.status !== 200) throw new Error(`could not set ${user.username} to ${status}: ${res.status} ${JSON.stringify(res.body)}`);
}

/** Locks an account the way a person does: five wrong sign-in attempts (LOCAL_LOCKOUT_THRESHOLD). */
export async function lockUser(tid, user) {
  for (let i = 0; i < 5; i++) {
    await fetch(`${ENV.apiBase}/api/v1/session/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: user.username, password: `wrong-${i}-${user.password}` }),
      signal: AbortSignal.timeout(ENV.requestTimeoutMs),
    });
  }
  const row = await userNamed(tid, user.username);
  if (!row || row.locked !== true) throw new Error(`${user.username} did not lock after five wrong attempts: ${JSON.stringify(row && { locked: row.locked, status: row.status })}`);
}

/** Signs a user in over the API and returns the bearer token. Clears the forced password change first. */
export async function tokenFor(user, { clearForcedChange = true } = {}) {
  const login = async (password) => {
    const res = await fetch(`${ENV.apiBase}/api/v1/session/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: user.username, password }), signal: AbortSignal.timeout(ENV.requestTimeoutMs),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const first = await login(user.password);
  if (first.status !== 200) throw new Error(`fixture user ${user.username} could not sign in: ${first.status}`);
  if (!first.body.mustChangePassword || !clearForcedChange) return { token: first.body.token, password: user.password };
  const next = `${user.password}-2`;
  const changed = await fetch(`${ENV.apiBase}/api/v1/session/change-password`, {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${first.body.token}` },
    body: JSON.stringify({ newPassword: next, currentPassword: user.password }), signal: AbortSignal.timeout(ENV.requestTimeoutMs),
  });
  if (changed.status !== 200) throw new Error(`could not clear the forced password change for ${user.username}: ${changed.status}`);
  const again = await login(next);
  if (again.status !== 200 || again.body.mustChangePassword) throw new Error(`${user.username} still has to change the password after changing it`);
  return { token: again.body.token, password: next };
}

/** Deletes every user in `made` (suspended or not), retrying a hosted instance's transient 5xx; returns what could not be removed. */
export async function cleanup(tid, made) {
  const left = [];
  for (const username of made.splice(0)) {
    let last = "";
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const row = await userNamed(tid, username);
        if (!row) { last = ""; break; }
        const res = await apiJson(`/api/v1/admin/tenants/${tid}/users/${row.id}`, { method: "DELETE", headers: { "if-match": row.etag } });
        if (res.status === 200) { last = ""; break; }
        last = String(res.status);
      } catch (error) { last = error.message; }
      await sleep(1500 * (attempt + 1));
    }
    if (last) left.push(`${username} (${last})`);
  }
  return left;
}

// ---------------------------------------------------------------------------------------
// Page readers
// ---------------------------------------------------------------------------------------

/** The visible action buttons/labels in one Users row, in order (Edit, Menu access, Built-in, You, ...). */
export async function rowActions(sess, username) {
  return sess.exec(
    "const r=document.querySelector(\"#ta-rows tr[data-user='\"+arguments[0]+\"']\");return r?[...r.querySelectorAll('.ta-row-actions > *')].map(a=>a.textContent.trim()):null;",
    [username]);
}

/** The rows the Users list shows now: [{ user, status, pills }]. */
export async function shownUsers(sess) {
  return sess.exec(
    "return [...document.querySelectorAll('#ta-rows tr[data-user]')].map(r=>({user:r.dataset.user,status:(r.querySelector('td:nth-child(3) .ta-pill')||{}).textContent||'',pills:[...r.querySelectorAll('.ta-pill')].map(p=>p.textContent.trim())}));");
}

/** The four filter chips: [{ id, label (with count), title, pressed }]. */
export async function chips(sess) {
  return sess.exec(
    "return [...document.querySelectorAll('#ta-chips .ta-chip')].map(c=>({id:c.dataset.filter,text:c.textContent.trim(),title:c.getAttribute('title'),pressed:c.getAttribute('aria-pressed')==='true'}));");
}

/** Relative luminance and contrast ratio of two rgb()/rgba() strings, optionally faded by `alpha` over `over`. */
export async function contrastOf(sess, css) {
  return sess.exec(`
    const e=document.querySelector(arguments[0]); if(!e) return null;
    const cs=getComputedStyle(e);
    const parse=s=>{const m=String(s).match(/rgba?\\(([^)]+)\\)/);if(!m)return null;const p=m[1].split(',').map(x=>parseFloat(x));return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1};};
    const page=(()=>{let n=e.parentElement;while(n){const c=parse(getComputedStyle(n).backgroundColor);if(c&&c.a>0.99)return c;n=n.parentElement;}return {r:0,g:0,b:0,a:1};})();
    const mix=(f,b,a)=>({r:f.r*a+b.r*(1-a),g:f.g*a+b.g*(1-a),b:f.b*a+b.b*(1-a)});
    const lum=c=>{const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b);};
    const op=parseFloat(cs.opacity);
    const bgRaw=parse(cs.backgroundColor)||{r:0,g:0,b:0,a:0}, fgRaw=parse(cs.color);
    const bg=mix(bgRaw,page,bgRaw.a), fg=mix(fgRaw,bg,fgRaw.a);
    const bgSeen=mix(bg,page,op), fgSeen=mix(fg,page,op);
    const a=lum(fgSeen), b=lum(bgSeen);
    return {opacity:op,ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05),text:e.textContent.trim(),disabled:!!e.disabled};`,
  [css]);
}

/**
 * A user may hold only a few live sessions (SESSION_MAX_PER_USER, default 5) and each sign-in as the
 * same administrator ends the oldest, so on a shared stack the browser's session can be ended between
 * two cases. This asks the API whether the browser's token still works and, when it does not, signs in
 * again on the real gate. Returns true when it had to sign in again.
 */
export async function ensureSignedIn(sess) {
  const status = () => sess.exec(
    "const t=sessionStorage.getItem('sbe_token')||localStorage.getItem('sbe_token');if(!t)return 0;const x=new XMLHttpRequest();x.open('GET','/api/v1/session/me',false);x.setRequestHeader('authorization','Bearer '+t);try{x.send();}catch(e){return -1;}return x.status;");
  const url = String(await sess.url());
  if (!url.startsWith(ENV.webBase)) await sess.go(`${ENV.webBase}/`);
  if ((await status()) === 200) return false;
  await sess.go(`${ENV.webBase}/`);
  await waitFor(() => sess.find("css selector", "#gate:not(.hidden) #login"), { timeout: 60000, message: "the sign-in gate" });
  for (const [css, value] of [["#username", ENV.username], ["#password", ENV.password]]) {
    const el = await sess.find("css selector", css);
    if (el) { await sess.clear(el); await sess.type(el, value); }
  }
  await sess.click(await sess.find("css selector", "#gate #login"));
  await waitFor(() => sess.find("css selector", "#console-root:not(.hidden) .opsc-sidebar"), { timeout: 60000, message: "the console to open after signing in again" });
  return true;
}
