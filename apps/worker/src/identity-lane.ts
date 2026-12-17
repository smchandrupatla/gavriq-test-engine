/**
 * Identity lane: the engine hands every running execution its own pool identity
 * (`metadata.identity_lane`, see leaseIdentityLane in apps/api/src/routes/
 * executions.ts), so two cases running at the same time never share a signed-in
 * user. Here the lane becomes the identity every case of that execution uses:
 * {{username}} / {{password}} resolve to the lane's `pool_user_<lane>` /
 * `pool_pass_<lane>`. An execution without a lane (no pool on the environment,
 * or claimed from an older API) keeps the environment's own username.
 */
export function withIdentityLane(vars: Record<string, string>, lane: unknown): Record<string, string> {
  const n = typeof lane === 'number' ? lane : typeof lane === 'string' && lane !== '' ? Number(lane) : NaN;
  if (!Number.isInteger(n) || n < 0) return vars;
  const user = vars[`pool_user_${n}`];
  if (user === undefined) return vars;
  const out: Record<string, string> = { ...vars, identity_lane: String(n), username: user };
  const pass = vars[`pool_pass_${n}`];
  if (pass !== undefined) out.password = pass;
  return out;
}

export type WorkerAccount = { worker: string; lane: number; operator: string; password: string; admin: string; adminPassword: string };

/** The local roster is pinned to the worker. Never use demo credentials or a case-key hash here. */
export function dedicatedVars(vars: Record<string,string>, worker: string, lane: unknown, account: WorkerAccount) {
  if (!Number.isSafeInteger(lane) || Number(lane)<0 || account.worker!==worker || account.lane!==lane ||
      account.operator!=='te-worker-user-'+lane || account.admin!=='gpw-admin-'+lane ||
      !account.password || !account.adminPassword || account.password===account.adminPassword) {
    throw new Error('Dedicated worker account is missing or does not match the assigned lane');
  }
  const out:Record<string,string> = {...vars, identity_lane:String(lane), worker_slot:String(lane),
    worker_admin_slot:String(lane), username:account.operator, worker_user:account.operator,
    password:account.password, worker_pass:account.password, admin_username:account.admin,
    worker_admin:account.admin, admin_password:account.adminPassword, worker_adminpass:account.adminPassword};
  // Older catalogue cases refer to numbered aliases directly. A worker can
  // resolve those placeholders only to its own operator and administrator.
  for (const key of Object.keys(out)) {
    if (/^pool_user_\d+$/.test(key)) out[key]=account.operator;
    if (/^pool_pass_\d+$/.test(key)) out[key]=account.password;
    if (/^pool_admin_\d+$/.test(key)) out[key]=account.admin;
    if (/^pool_adminpass_\d+$/.test(key)) out[key]=account.adminPassword;
  }
  return out;
}
