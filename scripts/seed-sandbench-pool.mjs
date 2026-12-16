#!/usr/bin/env node
/**
 * Create the dedicated test-worker identities on a LOCAL Sand Bench and make them ready to use.
 *
 * Sand Bench makes a user whose password an administrator set change it before using the application
 * (403 password_change_required on every other route). So each user is created with a throwaway password,
 * signed in once, and moved to the real one through the application's own change-password route — which clears
 * the flag. The shared demo users (analyst, admin) are not touched.
 *
 *   node scripts/seed-sandbench-pool.mjs --api http://127.0.0.1:8787 --admin-pass <pw> --pool-password <pw> [--count 20] [--prefix te-worker-user]
 *
 * The pool password must satisfy Sand Bench's rule (12+ characters, not a common one). It goes into the engine's
 * .env as SB_POOL_PASSWORD and reaches the workers through the environment's secret_env, never into git.
 * Safe to run again: a user that already exists is signed in with the pool password and left as it is.
 */
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(`--${n}`); return i === -1 ? d : args[i + 1]; };
const API = String(flag('api', 'http://127.0.0.1:8787')).replace(/\/$/, '');
const ADMIN = flag('admin-user', 'admin');
const ADMIN_PASS = flag('admin-pass', process.env.SB_ADMIN_PASS);
const POOL_PASS = flag('pool-password', process.env.SB_POOL_PASSWORD);
// --role <name>: give each created user that role of the tenant (for example Admin, for the SIT administrator lanes).
const ROLE = flag('role');
const COUNT = Number(flag('count', 20));
const PREFIX = flag('prefix', 'te-worker-user');
const TENANT = flag('tenant', 'tenant_default');
if (!ADMIN_PASS || !POOL_PASS) { console.error('--admin-pass and --pool-password are required'); process.exit(2); }

async function call(path, init = {}, token) {
  const res = await fetch(`${API}${path}`, { ...init, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const login = async (username, password) => (await call('/api/v1/session/login', { method: 'POST', body: JSON.stringify({ username, password }) }));

let adminTok = null;
async function adminCall(path, init) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!adminTok) {
      const a = await login(ADMIN, ADMIN_PASS);
      if (a.status === 429) { console.log('rate limited, waiting 30 s'); await new Promise((r) => setTimeout(r, 30000)); continue; }
      adminTok = a.body.token;
      if (!adminTok) { console.error('admin sign-in failed', a.status); process.exit(1); }
    }
    const r = await call(path, init, adminTok);
    if (r.status === 401) { adminTok = null; continue; }
    return r;
  }
  return { status: 401, body: {} };
}

// Who exists already: a listing, not sign-in probes (failed sign-ins are rate limited).
const listed = await adminCall(`/api/v1/admin/tenants/${TENANT}/users`);
const existing = new Set((listed.body.data || []).map((u) => u.username));

let roleIds;
if (ROLE) {
  const roles = await adminCall(`/api/v1/admin/tenants/${TENANT}/roles`);
  const found = (roles.body.data || roles.body.roles || []).find((r) => String(r.name).toLowerCase() === ROLE.toLowerCase());
  if (!found) { console.error(`role "${ROLE}" not found in tenant ${TENANT}`); process.exit(1); }
  roleIds = [found.id];
}

let ready = 0;
for (let i = 0; i < COUNT; i++) {
  const username = `${PREFIX}-${i}`;
  let current = POOL_PASS;
  let tok = null;
  if (existing.has(username)) {
    const known = await login(username, POOL_PASS);
    if (known.body.token && known.body.mustChangePassword !== true) { ready++; console.log(`${username}: ready (existing)`); await call('/api/v1/session/logout', { method: 'POST' }, known.body.token); continue; }
    tok = known.body.token || null;
    if (!tok) { console.error(`${username}: exists but cannot sign in with the pool password; reset it in the console`); continue; }
  } else {
    const temp = `Tmp-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
    const made = await adminCall(`/api/v1/admin/tenants/${TENANT}/users`, { method: 'POST', body: JSON.stringify({ username, displayName: `Test worker ${i}`, email: `${username}@example.test`, password: temp, securityQuestion: 'Which test pool is this identity from?', securityAnswer: `engine-pool-${i}-answer`, dateOfBirth: '1990-01-01', ...(roleIds ? { roleIds } : {}) }) });
    if (made.status !== 201) { console.error(`${username}: create failed ${made.status} ${JSON.stringify(made.body).slice(0, 200)}`); continue; }
    const first = await login(username, temp);
    tok = first.body.token; current = temp;
  }
  if (!tok) { console.error(`${username}: could not sign in`); continue; }
  const changed = await call('/api/v1/session/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: current, newPassword: POOL_PASS }) }, tok);
  if (changed.status >= 300) { console.error(`${username}: change-password failed ${changed.status} ${JSON.stringify(changed.body).slice(0, 200)}`); continue; }
  const check = await login(username, POOL_PASS);
  const ok = check.body.token && check.body.mustChangePassword !== true;
  if (check.body.token) await call('/api/v1/session/logout', { method: 'POST' }, check.body.token);
  console.log(`${username}: ${ok ? 'ready' : 'STILL FLAGGED'}`);
  if (ok) ready++;
}
console.log(`${ready}/${COUNT} identities ready`);
process.exit(ready === COUNT ? 0 : 1);
