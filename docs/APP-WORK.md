# Workers that fix application code and take Jira tasks

A **builder** is the worker that changes an application's code. It takes two kinds of work:

- **A failing case whose application is at fault.** The defect has been sent from the Defect log, and either a reviewer
  marked it *fix the application* or the fixer agent found a production defect. A held defect is never taken.
- **An issue on the application's Jira board** that the application's settings let a worker take.

It is **off for every application** until someone switches it on (below). What it did is on the engine's **Code work** page
(`/work`) and in `GET /api/v1/work-items`: every step, every check-in with its commit and files, and what waits for a person.

## What happens to one piece of work

1. The builder claims it from the engine and makes a fresh copy of the application's repository. It never uses a folder a
   person works in.
2. It runs the repository's own checks. If they already fail, nothing is changed and the work waits half an hour.
3. The fix writer (the `claude` command signed in on the machine) changes files in that copy. It can read and edit there and
   nothing else: no shell, no network, no git.
4. Code, not a model, judges the change in a second clean copy: with only the new test the checks must fail, with the whole
   change they must pass. The writer gets three rounds.
5. A second agent, which did not write the change and can only read, looks for what checks miss and must agree
   (`second_check`). When it does not, its reason goes back to the writer.
6. The engine is asked once more, then the change is checked in to `main`. If `main` moved, the change goes on top and is
   checked again. Nothing is ever forced and no branch is left behind.
7. The defect is marked fixed with the commit, and the case proves it: by its next pass, or by a run or deploy started at
   once (`after_checkin`). A case that still fails goes back for another attempt, then to a person. Only the engine's own rerun
   marks a defect verified. A Jira issue moves to *In Review*, never to a done status.

Every check-in is recorded as made by a worker and **not reviewed by a person**.

## What a builder cannot do

- Change, rename or delete a test that exists. It adds tests.
- Touch automation, dependency and build files, standing rules, secrets, or the application's own `protected` list.
- Go over the limits on files and lines, or check in anything that looks like a password, key or token.
- Start on security-sensitive work (sign-in, permissions, keys, tenants, audit…) before a person presses **Go ahead**, or
  check in a change to such a file without an OK.
- Work on an application whose rule documents changed since they were reviewed (`config/gpw-authorities.json`), or whose
  profile in `config/gpw.json` does not list `apply_source`.
- Change its own settings: they are a file, and `config/**` is protected in the engine's own entry.

Residual risk: the checks run code the writer wrote, as the user the builder runs as. They get a short list of environment
variables and none of the keys, but they can reach that user's files. Use a separate account or machine for the builder.

## Settings: `config/app-work.json`

One entry per application. Nothing about a particular application is in the code.

| Setting | Meaning |
| --- | --- |
| `enabled` | The switch. `false` everywhere as delivered. |
| `delivery` | `direct`: to `branch` once the checks pass (owner decision, 2026-12-26). `ask`: the finished change waits on the Code work page for an OK. |
| `second_check` | `true` unless set to `false`: a second agent has to agree. It uses more of the Claude plan. |
| `repo`, `branch` | The GitHub repository and the branch check-ins go to. |
| `source`, `tests`, `protected` | Which files may change, which are tests, which are never touched. `*` and `**` work. |
| `setup`, `checks`, `check_minutes`, `pass_env` | Commands to prepare the copy and to judge a change, their time limit, and the names of the variables they need. |
| `max_files`, `max_lines`, `attempts` | Limits on one change and on tries before a person is asked. |
| `after_checkin`, `environment` | `wait`, `rerun` or `deploy`: how the case proves the fix. |
| `jira` | `project`, `label` (only issues with it; `null` takes all open ones), `types`, and the names of the two statuses. |

## Switching it on for one application

1. A person decides which repository, which Jira issues (the label), and whose Claude account pays for the writing.
2. In `config/app-work.json` set `enabled` to `true` and try the `setup` and `checks` commands by hand in a fresh clone.
   `setup` installs what the repository lists, so switching on is also the yes to that.
3. If the application has a profile in `config/gpw.json`, add `apply_source` to its `actions`.
4. On the machine that will run the builder:
   - **Git** signed in to GitHub with write access to *Contents* of that one repository (a fine-grained token is enough). A
     protected `main` must let that account push; otherwise the check-in is refused and shown as needing a person.
   - **Claude** signed in (`claude`), as the fixer agent already needs. Limits: `WORK_RUNS_PER_HOUR`, `WORK_BUDGET_USD`.
   - **Jira**, only for Jira tasks: `WORK_JIRA_URL`, `WORK_JIRA_EMAIL`, `WORK_JIRA_TOKEN` in `.env`, for an account that may
     browse, comment, edit and move issues in that project.
   - `WORKER_API_KEY` when the engine runs with sign-in on.
5. Rebuild the engine, then `npm run start:builder` (add `-- --once` to do one piece of work and stop).

To try it without touching the real repository, set `WORK_REMOTE_<KEY>` (for example `WORK_REMOTE_SAND_BENCH`) to a copy.

## The other workers

`apps/fixer-agent` changes test cases; a builder never does. `apps/jira-worker` is Sand Bench's own worker for KAN and goes
through pull requests; a builder skips every issue that worker has labelled. Do not give both the same issues.
