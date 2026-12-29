/**
 * The SFS environments of application `gavriq-sfs-enterprise` (S-H1 GSFSE-1740), seeded by seed-realistic-catalog.ts.
 *
 *   sfs-local        the standing gavriq-sfs-platform stack (API 8080, console 8088, App Assist 8787): reads only
 *   sfs-sbe-preprod  the Sand Bench + SFS integration stack (infra/integration/sandbench in the SFS repository), shared:
 *                    reads only
 *   sfs-sandbox      a throwaway SFS API started for a run (default 127.0.0.1:18180): the contract write cases
 *   sfs-int-sandbox  a throwaway SFS and Sand Bench pair started for a run (SFS 127.0.0.1:18280, Sand Bench
 *                    127.0.0.1:18287) and removed afterwards: the cases that send payments from Sand Bench into SFS
 *
 * The two standing environments declare write_api: prohibited, and the engine refuses any case that writes there,
 * whatever its tags (run-guards.ts writesData). The two throwaway ones allow writes. Each write target variable is
 * defined only on its throwaway environment (sandbox_api; int_sfs_api and int_sbe_api), so a write case elsewhere also
 * stops at the worker's pre-flight check before it sends anything.
 *
 * Targets are written for the host (127.0.0.1); a containerized worker re-points them at the host gateway. No password
 * is stored: the worker reads the SFS dev personas' password from SFS_DEV_PASSWORD and the throwaway Sand Bench
 * administrator's from SFS_INT_SANDBOX_SBE_ADMIN_PASSWORD (config.secret_env).
 */
const url = (name: string, fallback: string) => (process.env[name] || fallback).replace(/\/+$/, '');

export interface SfsEnvironment {
  key: string;
  name: string;
  envType: string;
  baseUrl: string;
  vars: Record<string, string>;
  secretEnv: Record<string, string>;
  safety: Record<string, string>;
}

const ports = () => ({
  api: url('SFS_LOCAL_API_URL', 'http://127.0.0.1:8080'),
  web: url('SFS_LOCAL_WEB_URL', 'http://127.0.0.1:8088'),
  appAssist: url('SFS_LOCAL_APP_ASSIST_URL', 'http://127.0.0.1:8787'),
});

// Writes are prohibited on the standing stacks (also gavriq-sfs-enterprise-local and -integration, GSFSE-2133). Load, soak
// and chaos need approval everywhere.
export const STANDING_SAFETY = {
  functional_smoke: 'allowed', read_only_api: 'allowed', write_api: 'prohibited', load: 'approval_required',
  stress: 'approval_required', soak: 'approval_required', chaos: 'approval_required', destructive_db: 'prohibited', security_scan: 'allowed',
};
const THROWAWAY = { ...STANDING_SAFETY, write_api: 'allowed' };
// The passwords are empty here and filled by the worker from its own environment (secret_env).
const SECRET_ENV = { sfs_password: 'SFS_DEV_PASSWORD' };
// The dev personas' user names (documented, not secret); the platform cases sign in as {{sfs_maker}} and the others.
const PERSONAS = { sfs_maker: 'admin', sfs_checker: 'checker', sfs_analyst: 'analyst', sfs_auditor: 'auditor' };

export function sfsEnvironments(): SfsEnvironment[] {
  const p = ports();
  const sandbox = url('SFS_SANDBOX_API_URL', 'http://127.0.0.1:18180');
  const intSfs = url('SFS_INT_SANDBOX_SFS_URL', 'http://127.0.0.1:18280');
  const intSbe = url('SFS_INT_SANDBOX_SBE_URL', 'http://127.0.0.1:18287');
  return [
    // sign_in_provider: the standing stack has the dev sign-in provider since SFS #87 (2026-12-29), so its identity-route cases run.
    // app_assist_dev_sign_in: its App Assist runs the local development sign-in on purpose (infra/deploy/.env.local, Q-041).
    // app_assist_web: App Assist's pages on their public origin (8789), where its sign-in sends the browser back.
    { key: 'sfs-local', name: 'SFS · local Docker (gavriq-sfs-platform)', envType: 'docker', baseUrl: p.web, vars: { ...p, ...PERSONAS, sfs_password: '', sign_in_provider: 'sfs-dev-signin', app_assist_dev_sign_in: 'on', app_assist_web: url('SFS_LOCAL_APP_ASSIST_WEB_URL', 'http://127.0.0.1:8789') }, secretEnv: SECRET_ENV, safety: STANDING_SAFETY },
    { key: 'sfs-sbe-preprod', name: 'SFS + Sand Bench · integration (sbe-sfs-preprod), reads only', envType: 'integration', baseUrl: p.web, vars: { ...p, sfs_password: '' }, secretEnv: SECRET_ENV, safety: STANDING_SAFETY },
    {
      key: 'sfs-sandbox', name: 'SFS · throwaway API for write cases', envType: 'docker', baseUrl: sandbox,
      // The platform cases that write (sfs-cases.ts) also sign in as the dev personas and use the intake machine key here.
      vars: { sandbox_api: sandbox, ...PERSONAS, sfs_password: '', sfs_intake_key: '' },
      secretEnv: { ...SECRET_ENV, sfs_intake_key: 'SFS_INTAKE_API_KEY' }, safety: THROWAWAY,
    },
    {
      key: 'sfs-int-sandbox', name: 'SFS + Sand Bench · throwaway pair for the payment sends', envType: 'docker', baseUrl: intSfs,
      vars: { int_sfs_api: intSfs, int_sbe_api: intSbe, sbe_admin_username: 'admin', sbe_admin_password: '', sfs_password: '' },
      secretEnv: { ...SECRET_ENV, sbe_admin_password: 'SFS_INT_SANDBOX_SBE_ADMIN_PASSWORD' }, safety: THROWAWAY,
    },
  ];
}
