# Docker space reclaim (engine copy)

The Test Engine runs about 40 browser workers in Docker, and they leave behind browser profile folders, old images and build cache. Docker's disk file on the
Windows drive only ever grows, so left alone it eventually fills the drive and Docker stops. A small routine clears out what nothing is using.

This is the engine's own copy of the routine that Sand Bench runs (`scripts/ops/docker-reclaim.mjs` there, KAN-2766 / IMP-OPS021). It exists so the engine
keeps itself tidy when the Sand Bench checkout is not there, or its scheduled task is not running. If Sand Bench is not running the routine, this one carries on by itself.

## What a run does

1. Stops quietly if Docker is not running, or if another reclaim (this repo's or Sand Bench's) is already working. Two prunes at once would fight over the same files.
2. Prunes nothing while a build, a deploy or a gate run is in flight, or while the Jira worker is rebuilding the local Sand Bench (see "The Jira worker's rebuild" below), and removes nothing created less than 10 minutes ago (so an image just built or about to be started again is safe).
3. Removes the browser profile folders in each worker's temp directory that are older than 10 minutes and that no live browser is using. This is not a prune, so it runs even while a build is in flight.
4. Prunes stopped containers, unused images, unused networks and build cache. Stopped containers of the long-lived stacks are left alone (see the next section).
5. **Never removes volumes** (the database and the evidence live there). `tests/docker-reclaim.test.ts` fails if a volume flag is ever added.
6. Writes what it did to `logs/docker-reclaim/reclaim.log` (one line per run) and `logs/docker-reclaim/last.json` (sizes before and after, and Docker's disk file size).

## Stacks that are never removed

The 10-minute grace period counts from when a container or image was **created**, not from when it stopped. So when the long-lived stacks stopped for any
reason (a Windows restart, a Docker Desktop restart, a disk compaction), the next run used to remove every one of their containers and then every image,
because no container used the images any more. That deleted the whole local stack on 2026-12-20 and again on 2026-12-22, and a rebuild takes about an hour.

Now the stopped containers of these compose projects are never removed, however old they are: `gavriq-test-engine`, `sand-bench-enterprise`,
`gavriq-ftp-desk`, `gavriq-kafka-desk`, `gavriq-mq-desk`, `gavriq-api-desk`, `gpw-stage`, `gavriq-sfs-platform` and `sbe-sfs-preprod`. Their images stay too, because a stopped container still
counts as using its image.

- **Changing the list.** Set the environment variable `DOCKER_RECLAIM_KEEP_PROJECTS` to the project names, separated by commas. It replaces the list, so
  repeat the names you still want. Set to an empty value it protects none (the old behaviour). A name that is not a compose project name (lower-case
  letters, digits, `-` and `_`) stops the run with an error. The scheduled task does not see a variable typed into a terminal: save it for the Windows
  user (`setx`), and sign out and in again if the task still uses the old value. In `cmd` and Windows PowerShell an empty value removes the variable, so
  the default list applies again. Another long-lived stack on the machine is protected only once its project name is in the list.
- **When a stack is down.** The routine never starts anything. When it finds stopped containers of a protected project that are meant to be running
  (restart policy `always` or `unless-stopped`), the run's line in `reclaim.log` says so, for example
  `kept 43 stopped container(s) of gavriq-test-engine: start them with docker compose up -d`. Use `docker compose up -d`, not `docker start`: the stack's
  network may have been pruned while it was down, and `up` makes it again.
- **How it is done.** Docker cannot say "not this project and not that one" in one prune: given two or more `label!=project=<name>` filters it protects
  nothing. So the routine prunes the containers that belong to no compose project with one command, and each other project that has stopped containers
  with a command that names it. A protected project is never named. `npm run ops:docker-reclaim:dry` names the protected projects and writes the exact
  commands a run would use to `last.json` (`plan`).
- **What is not covered.** Sand Bench's own copy of the routine (scheduled task `SandBench-DockerReclaim`) is a separate file. Until it has the same rule,
  it still removes the stopped containers and images of every stack on this machine.

## The Jira worker's rebuild

Before the Jira worker (`apps/jira-worker/`, `docs/JIRA-WORKER.md`) rebuilds the local Sand Bench it tags the image each service runs now
(`sand-bench-enterprise-api:jira-worker-previous`, and `-web`), so a rebuild that does not work can be taken back. Once the rebuild has replaced the
container, no container uses the tagged image, and the worker then waits up to 10 minutes for the new stack to answer. A prune in that time would delete
the only way back.

So a run is skipped while the worker holds its rebuild lock: the file `logs/jira-worker.deploy.lock` in this checkout, which the worker takes before the
build and releases when the stack has answered or the earlier images are back. The run's line in `reclaim.log` then reads
`skipped: the Jira worker is rebuilding the local Sand Bench`, and `--check-busy` answers the same with exit code 3.

- **A lock left behind never switches the routine off.** The lock counts only when the process it names is alive and its time is at most 150 minutes
  old (the age at which the worker itself takes a lock over; a live rebuild renews the time after each long step). A lock that is missing, damaged or dated in the future is not
  held. The routine only reads the file.
- **The lock of this checkout only.** The routine looks in the checkout its own script is in. The worker writes its lock under its engine root, which
  is the checkout its code is in unless `--engine-root` says otherwise.
- **`--force` prunes anyway.**
- **What is not covered.** Sand Bench's own copy of the routine (`SandBench-DockerReclaim`) does not know this lock. While it runs on the machine it can
  still delete the tagged image during a rebuild.

## Running it

```
npm run ops:docker-reclaim          # one run
npm run ops:docker-reclaim:dry      # say what a run would do, remove nothing
node scripts/ops/docker-reclaim.mjs --force          # run even while a build, a gate or the Jira worker's rebuild is in flight
node scripts/ops/docker-reclaim.mjs --min-age=0      # no grace period
node scripts/ops/docker-reclaim.mjs --check-busy     # exit 3 when a build, a gate or the Jira worker's rebuild is in flight, 0 when idle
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
