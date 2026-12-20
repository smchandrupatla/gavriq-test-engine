# Docker space reclaim (engine copy)

The Test Engine runs about 40 browser workers in Docker, and they leave behind browser profile folders, old images and build cache. Docker's disk file on the
Windows drive only ever grows, so left alone it eventually fills the drive and Docker stops. A small routine clears out what nothing is using.

This is the engine's own copy of the routine that Sand Bench runs (`scripts/ops/docker-reclaim.mjs` there, KAN-2766 / IMP-OPS021). It exists so the engine
keeps itself tidy when the Sand Bench checkout is not there, or its scheduled task is not running. If Sand Bench is not running the routine, this one carries on by itself.

## What a run does

1. Stops quietly if Docker is not running, or if another reclaim (this repo's or Sand Bench's) is already working. Two prunes at once would fight over the same files.
2. Prunes nothing while a build, a deploy or a gate run is in flight, and removes nothing newer than 10 minutes (so an image just built or about to be started again is safe).
3. Removes the browser profile folders in each worker's temp directory that are older than 10 minutes and that no live browser is using. This is not a prune, so it runs even while a build is in flight.
4. Prunes stopped containers, unused images, unused networks and build cache.
5. **Never removes volumes** (the database and the evidence live there). `tests/docker-reclaim.test.ts` fails if a volume flag is ever added.
6. Writes what it did to `logs/docker-reclaim/reclaim.log` (one line per run) and `logs/docker-reclaim/last.json` (sizes before and after, and Docker's disk file size).

## Running it

```
npm run ops:docker-reclaim          # one run
npm run ops:docker-reclaim:dry      # say what a run would do, remove nothing
node scripts/ops/docker-reclaim.mjs --force          # run even while a build is in flight
node scripts/ops/docker-reclaim.mjs --min-age=0      # no grace period
node scripts/ops/docker-reclaim.mjs --check-busy     # exit 3 when a build or gate is in flight, 0 when idle
```

## On a schedule

```
powershell -ExecutionPolicy Bypass -File scripts\ops\register-docker-reclaim.ps1            # every 5 minutes
powershell -ExecutionPolicy Bypass -File scripts\ops\register-docker-reclaim.ps1 -Minutes 60
powershell -ExecutionPolicy Bypass -File scripts\ops\register-docker-reclaim.ps1 -Remove
```

The task is named `GAVRIQ-TestEngine-DockerReclaim`. It needs no administrator rights, runs only while the user is signed in (the only time Docker Desktop runs), and
starts at an offset that falls between the runs of Sand Bench's `SandBench-DockerReclaim` task. The task's own "last result" column always shows 0 because the program is started
through `conhost --headless` (so no window flashes); read `logs/docker-reclaim/reclaim.log` instead.

## How the loops use it

`scripts/fix-case-loop.mjs` runs the routine itself every 5 minutes and when it starts. It, `scripts/quality-loop.mjs` and `scripts/regression-sweep.mjs` all pause
**new** cases only when the drive is nearly full **and** Docker's own disk has little room left. Running cases finish. They read Docker's free room from the newest
`last.json` of this repo and Sand Bench (`scripts/ops/reclaim-last.mjs`), so they work whichever routine ran last.

## Not forked

Sand Bench's daily compaction task (`SandBench-DockerCompact`, 04:00, needs administrator rights, stops Docker to shrink the disk file) is not copied. It acts on
the whole of Docker Desktop, not on this repo, so it stays where it is. If the disk file never shrinks and the drive still fills, ask for that task to be set up here too.
