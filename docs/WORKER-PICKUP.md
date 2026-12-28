# Why a worker does or does not pick up a run

Any worker may run any runnable case of any application. A run waits, or is refused, only for one of the reasons below, and
the Workers screen says which (`GET /api/v1/workers/allocation`, field `summary`).

## Refused before a worker sees it (the run ends as "blocked")

| Reason shown | What it means | What to do |
| --- | --- | --- |
| `Review changed rules authority for <app> in <file>` | A governing document of the application changed since it was last reviewed (`config/gpw-authorities.json`). | Read the change. If you agree with it, record its new hash as described in [GPW.md](GPW.md). |
| `Unavailable GPW source …` | The engine cannot read the application's checkout. | Set `GPW_<KEY>_ROOT` in `.env`, for SFS `GPW_GAVRIQ_SFS_ENTERPRISE_ROOT=../gavriq-sfs-enterprise`, and restart the engine. |
| `No GPW repository profile for <app>` | Only for work handed over by App Assist or a delivery. | Onboard the application ([GPW.md](GPW.md)). An ordinary run needs no profile. |

An application that was never onboarded runs unguided: no rules were agreed for it, so there are none to check.

## Waiting in the queue

| Reason | What to do |
| --- | --- |
| No worker is online. `docker compose up -d` does not start any. | `docker compose --profile workers up -d`, or set `COMPOSE_PROFILES=workers` in `.env`. |
| The workers cannot sign in to `sand-bench-local` (dedicated pool). A restart empties their identity files. Other environments' work is still taken. | `node scripts/gpw-accounts.mjs --restore-identities`, with `WORKER_REPLICAS` set to the number of workers. |
| The case needs a browser and only workers without one are free. | Wait, or start a worker that has one. With none online the case is taken and recorded as skipped, with the reason. |
| The environment's sign-ins are all in use, another SIT file runs there, or the machine is full. | Nothing: it starts when there is room. |

## What keeps a run from being lost or run twice

- A worker reports every 15 seconds and shows a sign of life on every running job every 30. A worker silent for 3 minutes is
  gone: its run goes back to the queue, at most three times, and is then marked failed with the reason.
- Each claim has an id, sent by the worker as `x-execution-claim`. Once a run has been handed on, answers under the old claim
  are refused and the old worker stops.
- The engine checks every minute, also when no worker is asking for work.
