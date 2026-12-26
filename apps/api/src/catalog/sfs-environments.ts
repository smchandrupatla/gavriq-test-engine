/**
 * The environments of application `sfs` (S-H1 GSFSE-1740). Used by seed-realistic-catalog.ts and by
 * scripts/sfs-register.mts, so the database seed and the API registration write the same rows.
 *
 *   sfs-local        the standing gavriq-sfs-platform stack (API 8080, console 8088, App Assist 8787)
 *   sfs-sbe-preprod  the Sand Bench + SFS integration stack (infra/integration/sandbench in the SFS repository):
 *                    the same SFS joined to the dedicated Sand Bench of project sbe-sfs-preprod (API 38787, web 38080)
 *   sfs-sandbox      a throwaway SFS API started for a run (default 127.0.0.1:18180), the only target of writes
 *
 * Targets are written for the host (127.0.0.1); a containerized worker re-points them at the host gateway. The dev
 * personas' password is the published dev-only default of an SFS started with PLATFORM_ENV=dev
 * (services/platform-api/routes_dev_login.go), and Sand Bench's preprod administrator uses its published demo
 * password (infra/integration/sandbench/README.md); a worker with SFS_DEV_PASSWORD or SBE_SFS_PREPROD_ADMIN_PASSWORD
 * set uses those instead. Only sfs-sandbox defines sandbox_api and only sfs-sbe-preprod defines sbe_api, so a case
 * that writes stops at the worker's pre-flight check anywhere else (sfs-case-kit.ts).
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

// Writes are allowed by policy only on the throwaway API. Load, soak and chaos need approval everywhere.
const SAFETY = {
  functional_smoke: 'allowed', read_only_api: 'allowed', write_api: 'prohibited', load: 'approval_required',
  stress: 'approval_required', soak: 'approval_required', chaos: 'approval_required', destructive_db: 'prohibited', security_scan: 'allowed',
};
const SECRET_ENV = { sfs_password: 'SFS_DEV_PASSWORD', sbe_admin_password: 'SBE_SFS_PREPROD_ADMIN_PASSWORD' };

export function sfsEnvironments(): SfsEnvironment[] {
  const p = ports();
  const sandbox = url('SFS_SANDBOX_API_URL', 'http://127.0.0.1:18180');
  return [
    { key: 'sfs-local', name: 'SFS · local Docker (gavriq-sfs-platform)', envType: 'docker', baseUrl: p.web, vars: { ...p, sfs_password: 'password' }, secretEnv: SECRET_ENV, safety: SAFETY },
    {
      key: 'sfs-sbe-preprod', name: 'SFS + Sand Bench · integration (sbe-sfs-preprod)', envType: 'integration', baseUrl: p.web,
      vars: {
        ...p, sfs_password: 'password',
        sbe_api: url('SBE_SFS_PREPROD_API_URL', 'http://127.0.0.1:38787'),
        sbe_web: url('SBE_SFS_PREPROD_WEB_URL', 'http://127.0.0.1:38080'),
        sbe_admin_username: 'admin', sbe_admin_password: 'password',
      },
      secretEnv: SECRET_ENV, safety: SAFETY,
    },
    { key: 'sfs-sandbox', name: 'SFS · throwaway API for write cases', envType: 'docker', baseUrl: sandbox, vars: { sandbox_api: sandbox, sfs_password: 'password' }, secretEnv: SECRET_ENV, safety: { ...SAFETY, write_api: 'allowed' } },
  ];
}
