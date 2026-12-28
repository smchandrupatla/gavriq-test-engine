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

## Keep it running: `scripts/ops/sandbench-keepalive.mjs`

Sand Bench's nightly gates stop this stack (about 01:41 UTC) and leave it stopped. The Docker reclaim keeps the stopped containers
and their images (`DEFAULT_KEEP_PROJECTS` in `scripts/ops/docker-reclaim.mjs`), so starting the stack again needs no rebuild.
The keepalive does that start. Each pass:

1. Does nothing while a gate, a build, a deploy or the Jira worker's rebuild is in flight. It asks this checkout's and Sand
   Bench's `docker-reclaim.mjs --check-busy`.
2. Lists the containers of the compose project `sand-bench-enterprise` and finds which of db, api, web, app-assist-db,
   app-assist, dbviewer and testhub are not running.
3. Starts them with the command above, adding `--build` only for a service whose image is missing, then runs the migrate step.
4. Appends one line to `logs/sandbench-keepalive.log` when it started something or failed. A pass with nothing to do writes
   nothing.

It never runs `down`, never touches another compose project and never prints a setting's value. It starts what
`../sbe-local-stack` holds and does not update that worktree. swaggerportal, agentmonitor and sit-console are not kept
running.

To run it every 30 minutes with no window, as the user who runs Docker Desktop (no administrator rights needed), register the
task from PowerShell:

```powershell
$repo = 'D:\smchandrupatla\gavriq-test-engine'
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -WorkingDirectory $repo `
  -Argument "--headless `"C:\Program Files\nodejs\node.exe`" `"$repo\scripts\ops\sandbench-keepalive.mjs`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 30)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'GAVRIQ-SandBench-Keepalive' -Action $action -Trigger $trigger -Settings $settings -Force `
  -Description 'GAVRIQ Test Engine: starts the local Sand Bench stack again when it is stopped. scripts/ops/sandbench-keepalive.mjs'
```

`Unregister-ScheduledTask -TaskName GAVRIQ-SandBench-Keepalive -Confirm:$false` removes it. The task's "last result" is
always 0 because conhost does not pass the exit code on. Read the log instead.
