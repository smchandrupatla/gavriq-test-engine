# Production hardening checklist

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | yes | Postgres connection string |
| `PORT` | no | Default `8787` |
| `RBAC_ENABLED` | recommended | `true` in production |
| `WORKER_API_KEY` | recommended | Shared secret; workers send `X-Worker-Key` |
| `JWT_SECRET` | optional | For gateway-validated Bearer tokens |
| `AUTO_SEED` | no | Only for empty/dev environments |
| `TARGET_BASE_URL` | worker | Default target under test |

## Enable RBAC

```bash
export RBAC_ENABLED=true
export WORKER_API_KEY="$(openssl rand -hex 32)"
```

Clients must send:

```
x-actor-id: <user-id>
x-actor-roles: test_engineer,developer
```

Workers must send:

```
x-worker-key: <WORKER_API_KEY>
```

## Roles

`test_admin` · `test_manager` · `test_architect` · `test_engineer` · `developer` · `performance_engineer` · `security_tester` · `release_manager` · `auditor` · `viewer` · `automation_agent` · `worker`

## Safety policy

Never set production environment `safety_policy` categories to `allowed` for:
- `destructive_db`
- `chaos`
- `stress`

Use `approval_required` or `prohibited`.

## Audit

Sensitive actions (executions, case writes) should appear in `audit_events`.

```bash
curl -s localhost:8787/api/v1/audit \
  -H 'x-actor-id: auditor' -H 'x-actor-roles: auditor'
```

## Network

- Bind API to private network; expose only via reverse proxy with TLS
- Do not publish worker ports
- Restrict Postgres to API/worker network only

# Continuous verification

The repository provides two bounded monitors:

- `npm run monitor:workload -- --environment <environment>` repeatedly queues one representative login, API health and performance run. It runs serially and stops after `WORKLOAD_MAX_RUNS` (`--max-runs`). Set `WORKLOAD_STOP_FILE` or send `SIGINT`/`SIGTERM` to cancel the active run. Its JSON state is written to `WORKLOAD_STATE_FILE`.
- `npm run monitor:cve` audits the production npm graph and publishes the report to the existing Security scans register. `--continuous` enables repetition; `CVE_MAX_SCANS`, `CVE_INTERVAL_MS`, and `CVE_STOP_FILE` bound and stop it. Use `--no-publish` for a local report. Reports are written under `logs/security/`, and scanner errors are reported as errors rather than passes.

Keep monitor credentials in process environment variables. Do not place them in case definitions, stop files, state files, or committed configuration. The monitor does not replace container image/OS scanning or audits of other ecosystems.
