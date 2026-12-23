# The local Sand Bench stack the workers test

The workers run their cases against a Sand Bench stack on this machine. This folder holds what the Test Engine owns of
that deployment: the host ports, and the way the stack is built from a clean copy of Sand Bench's `main`.

## Build from a clean copy, not from the working checkout

The Sand Bench checkout next to this one (`../sand-bench-enterprise`) is somebody's desk: it can hold uncommitted work.
The stack the workers test is built from a separate worktree that only ever holds what is on `origin/main`:

```bash
git -C ../sand-bench-enterprise fetch origin
git -C ../sand-bench-enterprise worktree add --detach ../sbe-local-stack origin/main   # once
git -C ../sbe-local-stack checkout --detach origin/main                               # every later deploy
```

Secrets and state stay with the real checkout: pass its `.env` with `--env-file` and set `SBE_HOST_STATE_DIR` to it.

## Host ports

Sand Bench publishes its database, API and web console on 5432, 8787 and 8080. If another stack already holds one of
them, choose other ports and set them in **this** repository's `.env`:

```
SB_LOCAL_DB_PORT=25432
SB_LOCAL_API_PORT=28787
SB_LOCAL_WEB_PORT=28080
SB_LOCAL_API_URL=http://127.0.0.1:28787
SB_LOCAL_WEB_URL=http://127.0.0.1:28080
SIT_CONSOLE_SIT_API_BASE=http://host.docker.internal:28787
SIT_CONSOLE_SIT_WEB_BASE=http://host.docker.internal:28080
SIT_SIT_API_BASE=http://host.docker.internal:28787
SIT_SIT_WEB_BASE=http://host.docker.internal:28080
```

| Setting | Read by |
| --- | --- |
| `SB_LOCAL_*_PORT` | `compose.ports.yaml` in this folder: the ports the Sand Bench stack is published on |
| `SB_LOCAL_API_URL`, `SB_LOCAL_WEB_URL` | the engine's seed (`apps/api/src/seed-realistic-catalog.ts`), which writes them into the `sand-bench-local` environment at every reseed; `scripts/gpw-accounts.mjs` and `scripts/fix-case-loop.mjs` on the host |
| `SIT_*_BASE` | the SIT console and SIT runner in `compose.yaml` |

Leave them all unset and everything is on Sand Bench's own ports, as before.

## Start or update the stack

```bash
set -a; . ./.env; set +a
export SBE_HOST_STATE_DIR="$(cd ../sand-bench-enterprise && pwd -W 2>/dev/null || pwd)"
docker compose -p sand-bench-enterprise --project-directory ../sbe-local-stack \
  --env-file ../sand-bench-enterprise/.env \
  -f ../sbe-local-stack/docker-compose.yml -f deploy/sandbench-local/compose.ports.yaml \
  --profile standalone-tools up -d --build db api web app-assist-db app-assist dbviewer testhub swaggerportal agentmonitor sit-console
docker compose -p sand-bench-enterprise --project-directory ../sbe-local-stack \
  --env-file ../sand-bench-enterprise/.env \
  -f ../sbe-local-stack/docker-compose.yml -f deploy/sandbench-local/compose.ports.yaml \
  exec -T api npx tsx apps/api/src/db/migrate.ts
```

The data volumes belong to the compose project `sand-bench-enterprise`, so the stack keeps its database whichever
folder it is started from. Never remove those volumes. After the engine is told new addresses, reseed it once
(`POST /api/v1/ops/seed-sandbench`, or restart it) so the `sand-bench-local` environment carries them.
