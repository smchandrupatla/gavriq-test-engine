-- ============================================================================
-- GAVRIQ Test Engine — Prompt 1 Foundation Schema
-- Application → Release → Component → Feature → Requirement
--   → Test Plan → Test Suite → Scenario → Test Case → Step → Assertion
-- Definitions are separate from executions/results.
-- ============================================================================

-- Concurrent schema bootstraps share this database-global extension.
SELECT pg_advisory_xact_lock(717820942);
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA public;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE test_type AS ENUM (
    'unit','component','service','api','ui','integration','system','e2e',
    'regression','smoke','sanity','acceptance','contract','database',
    'workflow','event','batch','scheduler','file','performance',
    'security','resilience','deployment','selenium-baseline','other'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE test_level AS ENUM ('unit','integration','system','acceptance');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE automation_status AS ENUM (
    'manual','automated','partially_automated','to_be_automated','not_automatable'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE test_lifecycle AS ENUM (
    'draft','ready_for_review','approved','active','maintenance','deprecated','archived'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE execution_status AS ENUM (
    'queued','preparing','running','passed','failed','skipped','blocked','cancelled','error','timed_out'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE result_verdict AS ENUM ('pass','pass_with_conditions','fail','inconclusive');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE severity AS ENUM ('critical','high','medium','low','trivial');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE priority AS ENUM ('p0','p1','p2','p3','p4');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE execution_location AS ENUM (
    'in_container','out_of_container','sidecar','worker_local','remote'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE environment_type AS ENUM (
    'localhost','development','integration','qa','sit','uat',
    'staging','pre_prod','production','docker','kubernetes',
    'aws','azure','gcp','remote'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE safety_category AS ENUM (
    'functional_smoke','read_only_api','write_api','load','stress',
    'soak','chaos','destructive_db','security_scan','deployment'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE failure_classification AS ENUM (
    'application_defect','assertion_failure','environment_problem',
    'infrastructure_failure','network_failure','authentication_problem',
    'test_data_problem','script_problem','dependency_failure',
    'deployment_problem','timeout','cleanup_failure','unknown'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The engine's worker reports a cleanup_failure classification when a case's
-- own cleanup step failed after its main assertions passed (see http.ts and
-- worker.ts). Older schemas were seeded before that value existed; add it on
-- the fly so the API's enum cast does not 500 on these reports.
ALTER TYPE failure_classification ADD VALUE IF NOT EXISTS 'cleanup_failure';

-- worker.ts refuses to run a case whose var references it cannot resolve
-- (validateCaseShape) and reports that refusal as atomic_contract_violation.
-- That classification was never added here, so saving the result 500'd with
-- "invalid input value for enum failure_classification" and the execution
-- never finished — permanently holding its identity lane (observed 2026-11-20
-- running the full Sand Bench catalog against sand-bench-local).
ALTER TYPE failure_classification ADD VALUE IF NOT EXISTS 'atomic_contract_violation';

-- ---------------------------------------------------------------------------
-- Hierarchy: Application → Release → Component → Feature → Requirement
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS applications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key           TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  description   TEXT,
  owner_id      TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  metadata      JSONB NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by    TEXT,
  updated_by    TEXT
);

CREATE TABLE IF NOT EXISTS releases (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  key             TEXT NOT NULL,
  name            TEXT NOT NULL,
  version         TEXT,
  status          TEXT NOT NULL DEFAULT 'planned',
  released_at     TIMESTAMPTZ,
  metadata        JSONB NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id, key)
);

CREATE TABLE IF NOT EXISTS components (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  key             TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id, key)
);

CREATE TABLE IF NOT EXISTS features (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  component_id    UUID NOT NULL REFERENCES components(id) ON DELETE CASCADE,
  key             TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (component_id, key)
);

CREATE TABLE IF NOT EXISTS requirements (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_id      UUID REFERENCES features(id) ON DELETE SET NULL,
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  key             TEXT NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT,
  external_id     TEXT,          -- Jira / Azure DevOps / etc.
  external_url    TEXT,
  status          TEXT NOT NULL DEFAULT 'open',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id, key)
);

-- ---------------------------------------------------------------------------
-- Test Repository: Suites, Plans, Scenarios, Cases, Steps, Assertions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS test_suites (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  key             TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT,
  suite_type      TEXT,          -- smoke | regression | api | performance | ...
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      TEXT,
  updated_by      TEXT,
  UNIQUE (application_id, key)
);

CREATE TABLE IF NOT EXISTS test_plans (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  release_id      UUID REFERENCES releases(id) ON DELETE SET NULL,
  key             TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT,
  status          TEXT NOT NULL DEFAULT 'draft',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      TEXT,
  updated_by      TEXT,
  UNIQUE (application_id, key)
);

CREATE TABLE IF NOT EXISTS test_plan_suites (
  test_plan_id  UUID NOT NULL REFERENCES test_plans(id) ON DELETE CASCADE,
  test_suite_id UUID NOT NULL REFERENCES test_suites(id) ON DELETE CASCADE,
  mandatory     BOOLEAN NOT NULL DEFAULT false,
  sort_order    INT NOT NULL DEFAULT 0,
  PRIMARY KEY (test_plan_id, test_suite_id)
);

CREATE TABLE IF NOT EXISTS test_scenarios (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  key             TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (application_id, key)
);

CREATE TABLE IF NOT EXISTS test_cases (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key                   TEXT NOT NULL UNIQUE,          -- human-readable e.g. TC-AUTH-001
  name                  TEXT NOT NULL,
  description           TEXT,
  application_id        UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  component_id          UUID REFERENCES components(id) ON DELETE SET NULL,
  feature_id            UUID REFERENCES features(id) ON DELETE SET NULL,
  requirement_id        UUID REFERENCES requirements(id) ON DELETE SET NULL,
  scenario_id           UUID REFERENCES test_scenarios(id) ON DELETE SET NULL,
  test_type             test_type NOT NULL DEFAULT 'other',
  test_level            test_level,
  preconditions         TEXT,
  dependencies          JSONB NOT NULL DEFAULT '[]',   -- array of test_case keys/ids
  test_data_ref         TEXT,
  environment_requirements JSONB NOT NULL DEFAULT '{}',
  execution_location_default execution_location DEFAULT 'out_of_container',
  execution_method      TEXT,                          -- selenium | playwright | pytest | rest | ...
  script                TEXT,                          -- script body or storage ref
  steps                 JSONB NOT NULL DEFAULT '[]',
  expected_results      TEXT,
  assertions            JSONB NOT NULL DEFAULT '[]',
  validation_rules      JSONB NOT NULL DEFAULT '{}',
  timeout_seconds       INT DEFAULT 300,
  retry_policy          JSONB NOT NULL DEFAULT '{"max":0}',
  severity              severity DEFAULT 'medium',
  priority              priority DEFAULT 'p2',
  tags                  TEXT[] NOT NULL DEFAULT '{}',
  owner_id              TEXT,
  author_id             TEXT,
  reviewer_id           TEXT,
  automation_status     automation_status NOT NULL DEFAULT 'manual',
  version               INT NOT NULL DEFAULT 1,
  lifecycle             test_lifecycle NOT NULL DEFAULT 'draft',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            TEXT,
  updated_by            TEXT
);

CREATE INDEX IF NOT EXISTS idx_test_cases_app ON test_cases(application_id);
CREATE INDEX IF NOT EXISTS idx_test_cases_lifecycle ON test_cases(lifecycle);
CREATE INDEX IF NOT EXISTS idx_test_cases_type ON test_cases(test_type);
-- Lookups by id or key (id::text = $1 OR key = $1, about 50 routes) use this with the key index instead of reading the whole table: a case fetch took 4 s at 12k cases.
CREATE INDEX IF NOT EXISTS idx_test_cases_id_text ON test_cases((id::text));
CREATE INDEX IF NOT EXISTS idx_test_cases_tags ON test_cases USING GIN(tags);

-- ---------------------------------------------------------------------------
-- Test bench representation (adopted from Sand Bench's Test cases screen):
-- what the case is for in plain words, who owns it, where it runs, how long it
-- takes, the links and notes around it, and the triage/collaboration state.
-- Steps (JSONB above) carry the same shape per entry: {text, expected, testData,
-- attachments} for people, plus the runner fields (action, url, ...) for workers.
-- ---------------------------------------------------------------------------
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS objective TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS component TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS environment TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS estimated_duration TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'Team';
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS automation_link TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS test_data TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]';
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS flakiness_notes TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS known_workarounds TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS common_failure_causes TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS triage_status TEXT NOT NULL DEFAULT 'None';
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS assignee TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS linked_issue_url TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS notes JSONB NOT NULL DEFAULT '[]';
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS watchers JSONB NOT NULL DEFAULT '[]';
DO $$ BEGIN
  ALTER TABLE test_cases ADD CONSTRAINT test_cases_visibility_check CHECK (visibility IN ('Public','Team','Private'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE test_cases ADD CONSTRAINT test_cases_estimated_duration_check
    CHECK (estimated_duration IS NULL OR estimated_duration IN ('Under 1m','1-5m','5-15m','15-60m','60m+'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE test_cases ADD CONSTRAINT test_cases_triage_status_check
    CHECK (triage_status IN ('None','Investigating','Assigned','Issue linked','Resolved'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_test_cases_triage ON test_cases(triage_status);
CREATE INDEX IF NOT EXISTS idx_test_cases_component ON test_cases(component);
-- The repository list's order (updated_at DESC, id) and the catalogue signature's
-- max(updated_at), which the console's case-list cache checks on every read.
CREATE INDEX IF NOT EXISTS idx_test_cases_updated ON test_cases(updated_at DESC, id);

-- Suspension: an operator takes a case out of every execution for a while
-- (flaky, blocked by a known defect, environment not ready) without changing
-- what the case is. A flag next to the lifecycle, not a lifecycle value, so
-- resuming puts the case back exactly as it was and a catalogue reseed (which
-- writes the lifecycle) never lifts a suspension. Enforced in
-- apps/api/src/suspension.ts: planners leave suspended cases out; a case
-- suspended after it was queued is recorded as "Skipped – suspended" when the
-- execution is claimed.
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS suspended_reason TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS suspended_by TEXT;
CREATE INDEX IF NOT EXISTS idx_test_cases_suspended ON test_cases(suspended_at) WHERE suspended_at IS NOT NULL;

-- False positive: the case failed, but the application (the baseline) is right and the case is not at fault
-- either — the failure came from the run (a flaky wait, a shared-data collision, a one-off environment hiccup).
-- A marked case still runs; its failures are recorded and shown as "false positive" with the reason, and the
-- auto-fix loop stops chasing it. Cleared when a person (or a later green result) lifts the mark.
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS false_positive_at TIMESTAMPTZ;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS false_positive_reason TEXT;
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS false_positive_by TEXT;

-- Fields a person changed in the console (column names). The catalogue seeds
-- (seed-realistic-catalog.ts, import-sit-catalog.ts) keep these columns as the
-- person left them instead of writing the catalogue's value over them; see
-- apps/api/src/catalog/user-edits.ts.
ALTER TABLE test_cases ADD COLUMN IF NOT EXISTS user_edited_fields TEXT[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS test_case_suites (
  test_case_id  UUID NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  test_suite_id UUID NOT NULL REFERENCES test_suites(id) ON DELETE CASCADE,
  sort_order    INT NOT NULL DEFAULT 0,
  PRIMARY KEY (test_case_id, test_suite_id)
);

CREATE TABLE IF NOT EXISTS test_case_versions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_case_id  UUID NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  version       INT NOT NULL,
  snapshot      JSONB NOT NULL,
  change_summary TEXT,
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (test_case_id, version)
);

CREATE TABLE IF NOT EXISTS test_steps (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_case_id  UUID NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  step_order    INT NOT NULL,
  action        TEXT NOT NULL,
  data          JSONB NOT NULL DEFAULT '{}',
  expected      TEXT,
  is_reusable   BOOLEAN NOT NULL DEFAULT false,
  reusable_key  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assertions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_case_id  UUID REFERENCES test_cases(id) ON DELETE CASCADE,
  test_step_id  UUID REFERENCES test_steps(id) ON DELETE CASCADE,
  assertion_type TEXT NOT NULL,   -- equals | contains | schema | status_code | ...
  expression    TEXT NOT NULL,
  expected_value TEXT,
  is_reusable   BOOLEAN NOT NULL DEFAULT false,
  reusable_key  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Environments (Prompt 3 foundation)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS environments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key             TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  env_type        environment_type NOT NULL DEFAULT 'development',
  base_url        TEXT,
  config          JSONB NOT NULL DEFAULT '{}',
  secrets_ref     TEXT,                    -- vault path / secret manager ref — NEVER raw secrets
  safety_policy   JSONB NOT NULL DEFAULT '{}', -- category → allowed|approval_required|prohibited
  worker_affinity TEXT[],
  status          TEXT NOT NULL DEFAULT 'active',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      TEXT,
  updated_by      TEXT
);

-- ---------------------------------------------------------------------------
-- Executions & Results (separate from definitions)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS executions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key                 TEXT NOT NULL UNIQUE,
  name                TEXT,                  -- human display name: case/suite name + timestamp
  requested_by        TEXT,
  test_plan_id        UUID REFERENCES test_plans(id) ON DELETE SET NULL,
  test_suite_id       UUID REFERENCES test_suites(id) ON DELETE SET NULL,
  test_case_ids       UUID[] NOT NULL DEFAULT '{}',
  environment_id      UUID REFERENCES environments(id) ON DELETE SET NULL,
  execution_location  execution_location DEFAULT 'out_of_container',
  worker_id           TEXT,
  status              execution_status NOT NULL DEFAULT 'queued',
  trigger_source      TEXT NOT NULL DEFAULT 'manual', -- manual|schedule|ci|agent|api
  started_at          TIMESTAMPTZ,
  finished_at         TIMESTAMPTZ,
  safety_override_id  TEXT,
  metadata            JSONB NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE executions ADD COLUMN IF NOT EXISTS name TEXT;

CREATE INDEX IF NOT EXISTS idx_executions_status ON executions(status);
CREATE INDEX IF NOT EXISTS idx_executions_env ON executions(environment_id);
-- Same for executions (every run completion looks its run up this way).
CREATE INDEX IF NOT EXISTS idx_executions_id_text ON executions((id::text));
-- Runs are groups of executions sharing metadata.run_group (trigger API, run-all).
CREATE INDEX IF NOT EXISTS idx_executions_run_group ON executions((metadata->>'run_group'));

-- A deploy of `ref` to one environment, triggered from the console or the API
-- and reported back by that environment's own deploy control plane (see
-- apps/api/src/routes/deployments.ts). `key` is the remote deploy job id.
-- `run_id` is a metadata.run_group value (runs have no dedicated table), set
-- only when mode = deploy_and_run and the deploy itself succeeded.
CREATE TABLE IF NOT EXISTS deployments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key             TEXT UNIQUE,
  application     TEXT NOT NULL,
  environment_id  UUID NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  ref             TEXT NOT NULL DEFAULT 'main',
  mode            TEXT NOT NULL DEFAULT 'deploy_only' CHECK (mode IN ('deploy_only', 'deploy_and_run')),
  status          TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'deploying', 'succeeded', 'failed')),
  commit          TEXT,
  version         TEXT,
  error           TEXT,
  run_id          TEXT,
  requested_by    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at      TIMESTAMPTZ,
  finished_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_deployments_env ON deployments(environment_id);
CREATE INDEX IF NOT EXISTS idx_deployments_created ON deployments(created_at DESC);

-- Lifecycle (apps/api/src/infra.ts): a deploy may ask for the environment to be
-- torn down once the run it queued has finished, whatever the verdict. The run
-- request a deploy was made for (a run that found its environment down) is kept
-- so the post-deploy run has the same scope the caller asked for.
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS teardown_after_run BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS teardown_job_id UUID;
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS run_request JSONB;
-- A deploy that is one iteration of a cycle (see cycle_runs below) carries the cycle id.
-- When its teardown succeeds, the engine starts the next iteration or marks the cycle done.
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS cycle_run_id UUID;

-- Cycle runs: deploy → run → tear down, repeated iterations_total times, so the user
-- can hammer an environment N times from one click. apps/api/src/cycle-run.ts starts
-- the first iteration; infra.ts advances the cycle on each teardown success and marks
-- it failed if a deploy or run step fails. Cancel stops the cycle after the current
-- iteration finishes (or immediately, cancelling any live run as well).
CREATE SEQUENCE IF NOT EXISTS cycle_run_key_seq;
CREATE TABLE IF NOT EXISTS cycle_runs (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key                     TEXT NOT NULL UNIQUE,
  application             TEXT NOT NULL,
  environment_id          UUID NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  iterations_total        INT NOT NULL CHECK (iterations_total BETWEEN 1 AND 100),
  iterations_done         INT NOT NULL DEFAULT 0,
  status                  TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'cancelled', 'failed')),
  current_deployment_id   UUID REFERENCES deployments(id) ON DELETE SET NULL,
  last_error              TEXT,
  requested_by            TEXT,
  started_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at             TIMESTAMPTZ,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cycle_runs_env_status ON cycle_runs (environment_id, status);
CREATE INDEX IF NOT EXISTS idx_cycle_runs_app ON cycle_runs (application, started_at DESC);

-- Clean-start cycle: before the first iteration, tear down whatever is on the stack and prune
-- Docker (stopped containers in the managed projects, dangling images, build cache older than
-- the policy's prune_build_cache_hours). Phase progresses: tearing_down → pruning → ready → nulled
-- when preparation is done, then normal cycle iterations begin.
ALTER TABLE cycle_runs ADD COLUMN IF NOT EXISTS clean_start BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE cycle_runs ADD COLUMN IF NOT EXISTS preparation_phase TEXT
  CHECK (preparation_phase IS NULL OR preparation_phase IN ('tearing_down', 'pruning', 'ready'));
ALTER TABLE cycle_runs ADD COLUMN IF NOT EXISTS preparation_prune_job_id UUID;

-- Infrastructure jobs: work for the host-side infra agent (apps/infra-agent),
-- which has git and docker where the compose stacks live. The control plane
-- decides when (after a run, idle, too long up, housekeeping cadence, a person);
-- the agent claims the oldest queued job, does it and reports back.
--   deploy    params {script, ref}                → the environment's deploy script
--   teardown  params {script, remove_images, remove_volumes}
--   prune     params {projects, image_prefixes, build_cache_hours, dry_run}
CREATE TABLE IF NOT EXISTS infra_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            TEXT NOT NULL CHECK (kind IN ('deploy', 'teardown', 'prune', 'scale_workers')),
  environment_id  UUID REFERENCES environments(id) ON DELETE CASCADE,
  deployment_id   UUID REFERENCES deployments(id) ON DELETE SET NULL,
  status          TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  reason          TEXT,                         -- requested | after_run | idle | max_uptime | housekeeping | run_on_down_environment
  params          JSONB NOT NULL DEFAULT '{}',
  result          JSONB NOT NULL DEFAULT '{}',
  log             TEXT,
  error           TEXT,
  agent_id        TEXT,
  requested_by    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at      TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_infra_jobs_status ON infra_jobs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_infra_jobs_env ON infra_jobs(environment_id, created_at DESC);
-- The check constraint on `kind` grew to include 'scale_workers' for the
-- SLA-driven auto-scaler. Older databases came up with the three-value
-- constraint, so drop + re-add it so an existing stack doesn't reject the new
-- kind on insert. Idempotent.
DO $$ BEGIN
  ALTER TABLE infra_jobs DROP CONSTRAINT IF EXISTS infra_jobs_kind_check;
  ALTER TABLE infra_jobs ADD CONSTRAINT infra_jobs_kind_check CHECK (kind IN ('deploy','teardown','prune','scale_workers'));
EXCEPTION WHEN undefined_table THEN NULL;
END $$;

-- The agents themselves: one row per host process, kept alive by heartbeats.
CREATE TABLE IF NOT EXISTS infra_agents (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  host            TEXT,
  version         TEXT,
  metadata        JSONB NOT NULL DEFAULT '{}',
  last_heartbeat  TIMESTAMPTZ NOT NULL DEFAULT now(),
  registered_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS execution_results (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id        UUID NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  test_case_id        UUID NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  status              execution_status NOT NULL,
  verdict             result_verdict,
  duration_ms         INT,
  started_at          TIMESTAMPTZ,
  finished_at         TIMESTAMPTZ,
  message             TEXT,
  classification      failure_classification,
  metrics             JSONB NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Remarks: what happened, in plain words. On a result they come from the worker
-- (one line per step, then the outcome); on an execution they are added by people
-- reviewing the run ({author, text, at}). Both are shown on the run screen.
ALTER TABLE execution_results ADD COLUMN IF NOT EXISTS remarks JSONB NOT NULL DEFAULT '[]';
-- Retries of the same worker delivery must not produce duplicate reviews.
-- Endurance passes get a fresh delivery ID, even for the same case.
ALTER TABLE execution_results ADD COLUMN IF NOT EXISTS delivery_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS execution_result_delivery ON execution_results(execution_id,delivery_id)
  WHERE delivery_id IS NOT NULL;
ALTER TABLE executions ADD COLUMN IF NOT EXISTS remarks JSONB NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_execution_results_exec ON execution_results(execution_id);
CREATE INDEX IF NOT EXISTS idx_execution_results_case ON execution_results(test_case_id);
-- Latest result per case (console summary) and "changed since" polling.
CREATE INDEX IF NOT EXISTS idx_execution_results_case_created ON execution_results(test_case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_execution_results_created ON execution_results(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_executions_created ON executions(created_at DESC);
-- "The latest runs of this application" (the console's live feed, polled by every open tab): without it every execution's metadata,
-- which carries the run's whole SLA plan, was unpacked on each poll (24k rows, 73k pages, 3-5 s).
CREATE INDEX IF NOT EXISTS idx_executions_app_created ON executions((metadata->>'application_key'), created_at DESC);
-- The claim's work-spreading check runs on every worker poll: what a worker has running, and when anything last started or finished.
-- Without these each poll read the whole executions table three times.
CREATE INDEX IF NOT EXISTS idx_executions_worker_active ON executions(worker_id) WHERE status IN ('running','preparing');
CREATE INDEX IF NOT EXISTS idx_executions_started ON executions(started_at DESC) WHERE started_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_executions_finished_started ON executions(finished_at DESC) WHERE started_at IS NOT NULL AND finished_at IS NOT NULL;
-- "Every execution that included this case" (the case's linked runs), whether or
-- not the case has reported a result in it yet.
CREATE INDEX IF NOT EXISTS idx_executions_case_ids ON executions USING GIN (test_case_ids);
-- Executions queued before 2026-11-29 carry the SLA plan's full list of exempt
-- cases (~40 KB each for a 9,000-case run), which made every scan of this table
-- slow (GET /api/v1/runs, GET /api/v1/executions). New runs store only the count
-- (routes/trigger.ts); shrink the old rows the same way. Idempotent: a trimmed
-- row no longer has the list, so it is never touched again.
UPDATE executions
   SET metadata = jsonb_set(metadata #- '{sla_plan,cases_excluded}', '{sla_plan,cases_excluded_count}',
                            to_jsonb(jsonb_array_length(metadata->'sla_plan'->'cases_excluded')))
 WHERE jsonb_typeof(metadata->'sla_plan'->'cases_excluded') = 'array';

CREATE TABLE IF NOT EXISTS evidence (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_result_id UUID NOT NULL REFERENCES execution_results(id) ON DELETE CASCADE,
  evidence_type       TEXT NOT NULL,  -- log|screenshot|request|response|metric|k8s_event|...
  storage_key         TEXT NOT NULL,
  content_type        TEXT,
  size_bytes          BIGINT,
  redacted            BOOLEAN NOT NULL DEFAULT false,
  metadata            JSONB NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The bytes behind an evidence row (screenshots, transcripts, logs). The database is the
-- only store: nothing is written to the repository or to a volume.
CREATE TABLE IF NOT EXISTS evidence_blobs (
  storage_key  TEXT PRIMARY KEY,
  content      BYTEA NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes   BIGINT NOT NULL,
  sha256       TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Retention and the orphan sweep pick blobs by age (evidence-store.ts). Not CONCURRENTLY: this file runs as one
-- multi-statement query, which Postgres treats as a transaction. The build reads only the table, not its TOAST data.
CREATE INDEX IF NOT EXISTS idx_evidence_blobs_created ON evidence_blobs(created_at);

-- Evidence is always read per result (run screen, evidence gate, reports).
CREATE INDEX IF NOT EXISTS idx_evidence_result ON evidence(execution_result_id);

-- Result and evidence are committed with a durable review request. An expired
-- lease can be reclaimed by any GPW. A review never changes the test verdict.
CREATE TABLE IF NOT EXISTS gpw_reviews (
  result_id UUID PRIMARY KEY REFERENCES execution_results(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'qa.review',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  worker_id TEXT,
  lease UUID,
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts INT NOT NULL DEFAULT 0,
  finished_at TIMESTAMPTZ,
  finding JSONB,
  issue_key TEXT
);
CREATE INDEX IF NOT EXISTS gpw_ready ON gpw_reviews(available_at, result_id) WHERE finished_at IS NULL;
CREATE INDEX IF NOT EXISTS gpw_active ON gpw_reviews(worker_id,available_at) WHERE finished_at IS NULL;
CREATE INDEX IF NOT EXISTS gpw_issue ON gpw_reviews(issue_key) WHERE issue_key IS NOT NULL;
ALTER TABLE gpw_reviews ADD COLUMN IF NOT EXISTS diagnosis JSONB;
ALTER TABLE gpw_reviews ADD COLUMN IF NOT EXISTS context_revision TEXT;
ALTER TABLE gpw_reviews ADD COLUMN IF NOT EXISTS review_digest TEXT;
-- A reference to a missing, truncated or overwritten file cannot prove a verdict.
CREATE OR REPLACE VIEW gpw_stored_evidence AS
  SELECT v.execution_result_id,v.evidence_type,v.storage_key,b.sha256,b.size_bytes,b.content
  FROM evidence v JOIN evidence_blobs b USING(storage_key)
  WHERE b.size_bytes>0 AND b.size_bytes=octet_length(b.content)
    AND b.sha256=encode(sha256(b.content),'hex');

-- Role assignments share the worker pool, with a separate lease from QA reviews.
CREATE TABLE IF NOT EXISTS gpw_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  objective TEXT NOT NULL,
  revision TEXT NOT NULL,
  requested_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attempts INT NOT NULL DEFAULT 0,
  worker_id TEXT,
  lease UUID,
  finished_at TIMESTAMPTZ,
  brief JSONB,
  blocked_reason TEXT
);
CREATE INDEX IF NOT EXISTS gpw_assignment_ready ON gpw_assignments(available_at) WHERE finished_at IS NULL;
ALTER TABLE gpw_assignments ADD COLUMN IF NOT EXISTS brief_digest TEXT;

-- One coordinator owns the next transition under a row lock. Role leases
-- remain independent so adding workers needs no plan rewrite.
CREATE TABLE IF NOT EXISTS gpw_missions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  environment_id UUID NOT NULL REFERENCES environments(id),
  objective TEXT NOT NULL, revision TEXT NOT NULL, base_revision TEXT NOT NULL,
  case_keys TEXT[] NOT NULL, requested_workers INT NOT NULL, requested_by TEXT,
  knowledge JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'planning',
  run_id TEXT, events JSONB NOT NULL DEFAULT '[]', reason TEXT,
  monitor_minutes INT, next_check TIMESTAMPTZ DEFAULT now(),
  deployment_id UUID REFERENCES deployments(id), approved_ref TEXT, rollback_ref TEXT,
  operation TEXT, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gpw_mission_next ON gpw_missions(next_check) WHERE next_check IS NOT NULL;
CREATE INDEX IF NOT EXISTS gpw_mission_app ON gpw_missions(application_id,created_at DESC);
ALTER TABLE gpw_assignments ADD COLUMN IF NOT EXISTS mission_id UUID REFERENCES gpw_missions(id) ON DELETE CASCADE;
ALTER TABLE gpw_assignments ADD COLUMN IF NOT EXISTS dependencies TEXT[] NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX IF NOT EXISTS gpw_mission_role ON gpw_assignments(mission_id,role);
CREATE TABLE IF NOT EXISTS gpw_lessons (
  mission_id UUID NOT NULL REFERENCES gpw_missions(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL, case_key TEXT NOT NULL, outcome TEXT NOT NULL, finding TEXT,
  evidence_count INT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (mission_id,run_id,case_key)
);

-- Coalesce recurring failures while a page update is in flight.
CREATE TABLE IF NOT EXISTS gpw_publications (
  issue_key TEXT PRIMARY KEY,
  application_key TEXT NOT NULL,
  latest_result UUID REFERENCES execution_results(id) ON DELETE CASCADE,
  observed_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  next_attempt TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease UUID,
  page_url TEXT,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS gpw_publication_ready ON gpw_publications(next_attempt) WHERE state = 'pending';

CREATE TABLE IF NOT EXISTS defect_links (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_result_id UUID NOT NULL REFERENCES execution_results(id) ON DELETE CASCADE,
  external_system     TEXT NOT NULL,  -- jira|azure|github|...
  external_id         TEXT NOT NULL,
  external_url        TEXT,
  status              TEXT,
  linked_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  linked_by           TEXT
);

-- ---------------------------------------------------------------------------
-- Workers (Prompt 3)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workers (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  capabilities    JSONB NOT NULL DEFAULT '[]',  -- runner types + locations
  labels          JSONB NOT NULL DEFAULT '{}',
  last_heartbeat  TIMESTAMPTZ,
  status          TEXT NOT NULL DEFAULT 'offline', -- online|offline|draining|busy
  current_load    INT NOT NULL DEFAULT 0,
  max_concurrency INT NOT NULL DEFAULT 4,
  metadata        JSONB NOT NULL DEFAULT '{}',
  registered_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Schedules (Prompt 7)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schedules (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  cron_expression TEXT,
  event_trigger   TEXT,            -- after_build|before_deploy|after_deploy|...
  test_plan_id    UUID REFERENCES test_plans(id) ON DELETE SET NULL,
  test_suite_id   UUID REFERENCES test_suites(id) ON DELETE SET NULL,
  test_case_ids   UUID[] DEFAULT '{}',
  environment_id  UUID REFERENCES environments(id) ON DELETE SET NULL,
  -- Application schedules run the whole application on the environment through
  -- the run planner (one execution per suite), narrowed by scope.
  application_id  UUID REFERENCES applications(id) ON DELETE CASCADE,
  scope           JSONB NOT NULL DEFAULT '{}',
  enabled         BOOLEAN NOT NULL DEFAULT true,
  last_run_at     TIMESTAMPTZ,
  next_run_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      TEXT
);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS application_id UUID REFERENCES applications(id) ON DELETE CASCADE;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS scope JSONB NOT NULL DEFAULT '{}';

-- ---------------------------------------------------------------------------
-- AI Proposals (Prompt 2 / 10)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_proposals (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type     TEXT NOT NULL,   -- requirement|openapi|code|defect|...
  source_ref      TEXT,
  proposed_case   JSONB NOT NULL,
  rationale       TEXT,
  status          TEXT NOT NULL DEFAULT 'proposed', -- proposed|accepted|rejected|edited
  application_id  UUID REFERENCES applications(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at     TIMESTAMPTZ,
  reviewed_by     TEXT
);

-- ---------------------------------------------------------------------------
-- Audit (Prompt 9)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id        TEXT,
  action          TEXT NOT NULL,
  resource_type   TEXT NOT NULL,
  resource_id     TEXT,
  application_id  UUID,
  environment_id  UUID,
  details         JSONB NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_events_created ON audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_resource ON audit_events(resource_type, resource_id);

-- ---------------------------------------------------------------------------
-- Scheduler: run targets, timezone-aware cron, and a log of every firing
-- ---------------------------------------------------------------------------
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS target JSONB;          -- {scope: all|types|suites|cases, ...}
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS last_outcome TEXT;     -- queued|skipped_overlap|skipped_empty|error
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS last_execution_id UUID REFERENCES executions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules(next_run_at) WHERE enabled;

CREATE TABLE IF NOT EXISTS schedule_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id   UUID REFERENCES schedules(id) ON DELETE SET NULL,  -- null = Run now
  trigger       TEXT NOT NULL,                                      -- schedule|manual|event
  target        JSONB NOT NULL,
  case_count    INT NOT NULL DEFAULT 0,
  execution_id  UUID REFERENCES executions(id) ON DELETE SET NULL,
  outcome       TEXT NOT NULL,                                      -- queued|skipped_overlap|skipped_empty
  requested_by  TEXT,
  message       TEXT,
  fired_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_schedule_runs_fired ON schedule_runs(fired_at DESC);

-- ---------------------------------------------------------------------------
-- Defect Manager: failures → defect reports → Sand Bench PM → rerun → verified
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS defect_key_seq;

CREATE TABLE IF NOT EXISTS defect_reports (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key                 TEXT NOT NULL UNIQUE,            -- DR-20260926-4f1a2b
  execution_id        UUID UNIQUE REFERENCES executions(id) ON DELETE SET NULL,
  source              TEXT NOT NULL DEFAULT 'execution', -- execution|ingest
  status              TEXT NOT NULL DEFAULT 'open',      -- open|with_pm|fixing|rerunning|verified|reopened
  claimed_by          TEXT,
  claimed_at          TIMESTAMPTZ,
  rerun_execution_id  UUID REFERENCES executions(id) ON DELETE SET NULL,
  rerun_count         INT NOT NULL DEFAULT 0,
  history             JSONB NOT NULL DEFAULT '[]',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_defect_reports_status ON defect_reports(status);

CREATE TABLE IF NOT EXISTS defects (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key                 TEXT NOT NULL UNIQUE,            -- DEF-00042
  report_id           UUID NOT NULL REFERENCES defect_reports(id) ON DELETE CASCADE,
  fingerprint         TEXT NOT NULL,
  test_case_id        UUID REFERENCES test_cases(id) ON DELETE SET NULL,
  case_key            TEXT NOT NULL,
  case_name           TEXT NOT NULL,
  test_type           TEXT,
  category            TEXT NOT NULL DEFAULT 'unknown',
  severity            TEXT NOT NULL DEFAULT 'medium',
  status              TEXT NOT NULL DEFAULT 'open',
  message             TEXT NOT NULL,
  execution_id        UUID REFERENCES executions(id) ON DELETE SET NULL,
  execution_result_id UUID REFERENCES execution_results(id) ON DELETE SET NULL,
  occurrences         INT NOT NULL DEFAULT 1,
  rerun_attempts      INT NOT NULL DEFAULT 0,
  assignee            TEXT,
  fix_ref             TEXT,                            -- PR / commit URL from the fixer
  history             JSONB NOT NULL DEFAULT '[]',
  first_seen          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A verified defect that fails again files a new defect pointing at the old one.
ALTER TABLE defects ADD COLUMN IF NOT EXISTS regression_of UUID REFERENCES defects(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_defects_report ON defects(report_id);
CREATE INDEX IF NOT EXISTS idx_defects_fingerprint ON defects(fingerprint, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_defects_status ON defects(status);

-- One row per execution the Defect Manager has read, so replays are no-ops.
CREATE TABLE IF NOT EXISTS defect_ingests (
  execution_id  UUID PRIMARY KEY REFERENCES executions(id) ON DELETE CASCADE,
  report_id     UUID REFERENCES defect_reports(id) ON DELETE SET NULL,
  outcome       TEXT NOT NULL,                         -- report|recurring_only|clean|rerun
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Security scans: one row per scan a project posts (Sand Bench's commit-gate
-- security stage), and a register of findings with open/accepted/fixed status.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS security_scans (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key             TEXT NOT NULL UNIQUE,              -- SS-20260929-4f1a2b
  ingest_key      TEXT NOT NULL UNIQUE,              -- dedupes a retried post
  project         TEXT NOT NULL,
  repository      TEXT,
  branch          TEXT,
  commit_sha      TEXT,
  dirty           BOOLEAN NOT NULL DEFAULT false,
  trigger         TEXT NOT NULL DEFAULT 'manual',    -- gate|manual|scheduled
  result          TEXT NOT NULL,                     -- passed|failed|error
  fail_on         TEXT NOT NULL DEFAULT 'medium',
  started_at      TIMESTAMPTZ NOT NULL,
  finished_at     TIMESTAMPTZ NOT NULL,
  duration_ms     INT NOT NULL DEFAULT 0,
  total           INT NOT NULL DEFAULT 0,
  new_count       INT NOT NULL DEFAULT 0,
  accepted_count  INT NOT NULL DEFAULT 0,
  blocking_count  INT NOT NULL DEFAULT 0,
  by_severity     JSONB NOT NULL DEFAULT '{}',
  tools           JSONB NOT NULL DEFAULT '[]',
  findings        JSONB NOT NULL DEFAULT '[]',
  blocking        JSONB NOT NULL DEFAULT '[]',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_security_scans_project ON security_scans(project, finished_at DESC);

CREATE TABLE IF NOT EXISTS security_findings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project             TEXT NOT NULL,
  fingerprint         TEXT NOT NULL,
  rule                TEXT NOT NULL,
  category            TEXT NOT NULL,
  severity            TEXT NOT NULL,
  title               TEXT NOT NULL,
  file                TEXT,
  line                INT NOT NULL DEFAULT 0,
  detail              TEXT,
  url                 TEXT,
  status              TEXT NOT NULL,                 -- open|accepted|fixed
  accepted_reason     TEXT,
  reference           TEXT,
  occurrences         INT NOT NULL DEFAULT 1,
  reopen_count        INT NOT NULL DEFAULT 0,
  first_seen_scan_id  UUID REFERENCES security_scans(id) ON DELETE SET NULL,
  last_seen_scan_id   UUID REFERENCES security_scans(id) ON DELETE SET NULL,
  fixed_scan_id       UUID REFERENCES security_scans(id) ON DELETE SET NULL,
  first_seen          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen           TIMESTAMPTZ NOT NULL DEFAULT now(),
  fixed_at            TIMESTAMPTZ,
  UNIQUE (project, fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_security_findings_status ON security_findings(project, status, severity);

-- ---------------------------------------------------------------------------
-- Test Packs (Prompt 10)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS test_packs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key             TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  description     TEXT,
  content         JSONB NOT NULL DEFAULT '{}',  -- suite templates + config
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Settings (engine-wide configuration, e.g. run retention)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  id                 BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),  -- singleton row
  run_retention_days INT NOT NULL DEFAULT 5,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by         TEXT
);
INSERT INTO settings (id) VALUES (true) ON CONFLICT DO NOTHING;

-- test_type -> minutes; a type absent here uses the 30 s application default (see routes/settings.ts).
ALTER TABLE settings ADD COLUMN IF NOT EXISTS test_type_timeout_minutes JSONB NOT NULL DEFAULT '{}';
-- test_type -> integer: how many past runs of each type to retain. A type absent
-- here falls through to the default (2) that the API fills on read.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS test_type_retention JSONB NOT NULL DEFAULT '{}';
-- Stop a run after this many test cases in a row fail (anywhere in the run, including its start).
ALTER TABLE settings ADD COLUMN IF NOT EXISTS consecutive_failure_limit INT NOT NULL DEFAULT 20;
-- Rolling fail-rate cancel: cancel every queued execution in a run_group once
-- the group's recent-result window hits this fail rate. 0 disables the guard;
-- the window must have at least `rolling_fail_cancel_window` reported results
-- before the guard fires, so an early fail does not take the whole run down.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS rolling_fail_cancel_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS rolling_fail_cancel_window INT NOT NULL DEFAULT 20;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS rolling_fail_cancel_threshold_pct INT NOT NULL DEFAULT 50;
-- Infrastructure policy (idle/max-uptime teardown, housekeeping cadence, teardown defaults);
-- keys absent here take the defaults in apps/api/src/infra.ts.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS infra_policy JSONB NOT NULL DEFAULT '{}';

-- Per-run auto-fix loop: default cap on how many attempts the engine makes before it
-- parks the loop and logs the failing cases as defects. Each run can override this.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS auto_fix_default_max_attempts INT NOT NULL DEFAULT 2;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS fixer_agent_mode TEXT NOT NULL DEFAULT 'auto';           -- off | propose | auto
ALTER TABLE settings ADD COLUMN IF NOT EXISTS fixer_agent_diff_cap_lines INT NOT NULL DEFAULT 400;

-- ---------------------------------------------------------------------------
-- Quality Insights: versioned reviews of an application's test quality.
-- snapshot holds the facts the engine computed, analysis the review written
-- over them; a version is never rewritten and outlives run retention.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quality_insights (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  version         INT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'generating',  -- generating|ready|failed
  analyst         TEXT,                                 -- Claude | Built-in rules | name of an external agent
  model           TEXT,
  trigger_source  TEXT NOT NULL DEFAULT 'manual',       -- manual|agent|daily
  requested_by    TEXT,
  window_days     INT NOT NULL DEFAULT 30,
  snapshot        JSONB NOT NULL,
  analysis        JSONB,
  notice          TEXT,
  error           TEXT,
  usage           JSONB NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ,
  UNIQUE (application_id, version)
);

-- Daily Quality Insights: one row per application. The API's insights ticker
-- (insights/daily.ts) writes a new quality_insights version once per local day
-- at time_of_day in timezone (trigger_source 'daily'). Seeded for every
-- application at boot (ON CONFLICT DO NOTHING), so edits made on the Quality
-- insights screen survive restarts. last_slot is the scheduled instant last
-- claimed; claiming it with a compare-and-set keeps replicas from doubling up.
CREATE TABLE IF NOT EXISTS insights_schedules (
  application_id  UUID PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
  enabled         BOOLEAN NOT NULL DEFAULT true,
  time_of_day     TEXT NOT NULL DEFAULT '06:00',
  timezone        TEXT NOT NULL DEFAULT 'UTC',
  window_days     INT NOT NULL DEFAULT 30,
  last_slot       TIMESTAMPTZ,
  last_run_at     TIMESTAMPTZ,
  last_outcome    TEXT,          -- ready|failed|skipped_busy|error
  last_insight_id UUID REFERENCES quality_insights(id) ON DELETE SET NULL,
  last_error      TEXT,
  updated_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Held reports wait in the defect log until a person sends them to the implementation
-- manager (auto-approve off), so the product manager's queue only sees released ones.
ALTER TABLE defect_reports ADD COLUMN IF NOT EXISTS held BOOLEAN NOT NULL DEFAULT false;

-- Defect log: every failure the engine logs, and every defect a person raises by hand,
-- with its lifecycle (logged -> validated -> sent, or rejected), the run, test case,
-- environment and application version it was seen in, and its attachments.
CREATE SEQUENCE IF NOT EXISTS defect_log_key_seq;

CREATE TABLE IF NOT EXISTS defect_log (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key                   TEXT NOT NULL UNIQUE,              -- DL-000001
  application_id        UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  title                 TEXT NOT NULL,
  description           TEXT NOT NULL DEFAULT '',
  severity              TEXT NOT NULL DEFAULT 'medium',    -- low|medium|high|critical
  status                TEXT NOT NULL DEFAULT 'logged',    -- logged|validated|rejected|sent
  origin                TEXT NOT NULL DEFAULT 'manual',    -- auto|manual
  test_case_id          UUID REFERENCES test_cases(id) ON DELETE SET NULL,
  case_key              TEXT,
  run_id                TEXT,
  execution_id          UUID REFERENCES executions(id) ON DELETE SET NULL,
  execution_result_id   UUID REFERENCES execution_results(id) ON DELETE SET NULL,
  environment_id        UUID REFERENCES environments(id) ON DELETE SET NULL,
  environment_key       TEXT,
  application_version   TEXT NOT NULL DEFAULT 'not recorded',
  failure_message       TEXT,
  defect_report_id      UUID REFERENCES defect_reports(id) ON DELETE SET NULL,
  defect_id             UUID REFERENCES defects(id) ON DELETE SET NULL,
  logged_by             TEXT,
  validated_by          TEXT,
  validated_at          TIMESTAMPTZ,
  rejected_reason       TEXT,
  sent_by               TEXT,
  sent_at               TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS defect_log_status_idx ON defect_log (application_id, status);
CREATE INDEX IF NOT EXISTS defect_log_run_idx ON defect_log (run_id);

-- The named implementation manager (applications.metadata->implementation_manager) recorded
-- on a defect at the moment it is sent, so the record shows who received it.
ALTER TABLE defect_log ADD COLUMN IF NOT EXISTS implementation_manager TEXT;

-- Reviewer baseline decision: once a defect lands, a reviewer picks one of
-- three resolutions so the downstream fixer / implementation manager knows
-- which side of the gap to close.
--
--   fix_test_case  = the application is the baseline — the test is wrong and
--                    should be rewritten against the application's current
--                    behaviour (handed to the fixer agent / catalog editor).
--   fix_application = the test case is the baseline — the application has a
--                    real defect and should be fixed (handed to the dev team
--                    through the usual implementation-manager loop).
--   other          = something else (e.g. flake, environment, duplicate).
--                    resolution_notes carries the specifics.
--
-- Null means "not yet reviewed". The three canonical values are enforced
-- client- + server-side; the column is TEXT so adding a value later only
-- needs the UI + validator to change.
ALTER TABLE defect_log ADD COLUMN IF NOT EXISTS resolution              TEXT;
ALTER TABLE defect_log ADD COLUMN IF NOT EXISTS resolution_reviewer     TEXT;
ALTER TABLE defect_log ADD COLUMN IF NOT EXISTS resolution_notes        TEXT;
ALTER TABLE defect_log ADD COLUMN IF NOT EXISTS resolution_at           TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS defect_log_resolution_idx ON defect_log (resolution);

-- A sent defect's report carries its application key so the right application's implementation
-- manager (and feedback loop) picks it up, even for a manual defect with no execution behind it.
ALTER TABLE defect_reports ADD COLUMN IF NOT EXISTS application_key TEXT;
CREATE INDEX IF NOT EXISTS idx_defect_reports_application ON defect_reports (application_key);

-- Deploy-failure loop (apps/api/src/deploy-loop.ts): when a managed stack's deploy fails,
-- the engine opens a defect_reports row with kind='deploy' and hands it to the application
-- repo's agent through the same claim/fix lane every test defect uses. When the agent marks
-- the defect fixed, the engine redeploys (at the agent's fix_ref if given, otherwise the same
-- ref). The retry count is capped: after deploy_retry_cap attempts (default 5) the report
-- goes to status='parked', and the console banners the environment for offline investigation.
ALTER TABLE defect_reports ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'test';
ALTER TABLE defect_reports ADD COLUMN IF NOT EXISTS environment_id UUID REFERENCES environments(id) ON DELETE SET NULL;
ALTER TABLE defect_reports ADD COLUMN IF NOT EXISTS deploy_retry_count INT NOT NULL DEFAULT 0;
ALTER TABLE defect_reports ADD COLUMN IF NOT EXISTS deploy_retry_cap INT NOT NULL DEFAULT 5;
ALTER TABLE defect_reports ADD COLUMN IF NOT EXISTS deploy_last_ref TEXT;
ALTER TABLE defect_reports ADD COLUMN IF NOT EXISTS deploy_last_error TEXT;
CREATE INDEX IF NOT EXISTS idx_defect_reports_kind_env ON defect_reports (kind, environment_id);
-- At most one live deploy-failure report per environment (parked and verified don't count:
-- a new deploy failure after a parked report opens a fresh one).
CREATE UNIQUE INDEX IF NOT EXISTS idx_defect_reports_live_deploy
  ON defect_reports (environment_id)
  WHERE kind = 'deploy' AND status NOT IN ('parked', 'verified');

-- Attachments: a screenshot or system log either linked to the run's evidence (evidence_id)
-- or uploaded by a person (content).
CREATE TABLE IF NOT EXISTS defect_log_attachments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  defect_log_id   UUID NOT NULL REFERENCES defect_log(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL DEFAULT 'other',          -- screenshot|log|other
  name            TEXT NOT NULL,
  content_type    TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes      INT NOT NULL DEFAULT 0,
  sha256          TEXT,
  evidence_id     UUID REFERENCES evidence(id) ON DELETE SET NULL,
  content         BYTEA,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS defect_log_attachments_log_idx ON defect_log_attachments (defect_log_id);

-- Conversation on a defect: manual comments a person (or the implementation manager) adds,
-- alongside the lifecycle events the timeline derives from the record itself. Lets the
-- implementation manager ask for more detail and the tester answer, kept with the defect.
CREATE TABLE IF NOT EXISTS defect_log_comments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  defect_log_id   UUID NOT NULL REFERENCES defect_log(id) ON DELETE CASCADE,
  author          TEXT NOT NULL DEFAULT 'operator',
  body            TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS defect_log_comments_log_idx ON defect_log_comments (defect_log_id, created_at);

-- Per-run auto-fix loop (run-fix-loop.ts): one row per run_group the operator opted
-- into "auto-fix on failure" for. The loop looks at the latest attempt's failing
-- cases, classifies them (transient vs. real), reruns the failing subset after a
-- redeploy where applicable, and parks after `max_attempts` tries so the remaining
-- failures land in the defect log for a person.
CREATE TABLE IF NOT EXISTS run_fix_loops (
  run_id            TEXT PRIMARY KEY,                      -- the original run_group
  application_key   TEXT NOT NULL,
  environment_key   TEXT NOT NULL,
  max_attempts      INT NOT NULL DEFAULT 2,
  attempt           INT NOT NULL DEFAULT 1,                -- the attempt number of current_run_id (1 = original)
  state             TEXT NOT NULL DEFAULT 'running',       -- running | converged | parked | stopped
  phase             TEXT NOT NULL DEFAULT 'waiting_results', -- waiting_results | classifying | redeploying | rerunning | capped
  current_run_id    TEXT NOT NULL,                         -- run_group of the attempt we are watching
  case_keys         TEXT[] NOT NULL DEFAULT '{}',          -- the cases this loop is tracking (shrinks as cases pass)
  parked_case_keys  TEXT[] NOT NULL DEFAULT '{}',          -- cases that hit the cap without going green
  reason            TEXT,                                  -- user-visible status note
  last_error        TEXT,
  requested_by      TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS run_fix_loops_state_idx ON run_fix_loops (state);
CREATE INDEX IF NOT EXISTS run_fix_loops_current_idx ON run_fix_loops (current_run_id);

-- Per-attempt audit of what the loop did (rerun / redeploy / park / stop) so the
-- console can show a step history without re-reading every attempt's run.
ALTER TABLE run_fix_loops ADD COLUMN IF NOT EXISTS fix_actions JSONB NOT NULL DEFAULT '[]'::jsonb;
-- Passes in a row since the loop's last failure; a loop that failed converges at 3 (case-ownership.ts).
ALTER TABLE run_fix_loops ADD COLUMN IF NOT EXISTS passes_in_row INT NOT NULL DEFAULT 0;

-- The worker that ran a failing case owns it until the case passes 3 times in a row, the loop sets it aside or parks,
-- or the worker stops reporting (owner decision 2026-12-24). The claim route gives an owned case only to its owner
-- and gives an owner nothing else.
CREATE TABLE IF NOT EXISTS case_owners (
  loop_run_id   TEXT NOT NULL,
  case_key      TEXT NOT NULL,
  worker_id     TEXT NOT NULL,
  passes_in_row INT NOT NULL DEFAULT 0,
  state         TEXT NOT NULL DEFAULT 'fixing',   -- fixing | proving | passed | released
  reason        TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (loop_run_id, case_key)
);
CREATE INDEX IF NOT EXISTS case_owners_active ON case_owners(worker_id) WHERE state IN ('fixing','proving');
CREATE INDEX IF NOT EXISTS case_owners_active_case ON case_owners(case_key) WHERE state IN ('fixing','proving');

-- ---------------------------------------------------------------------------
-- AI test-case fixer: one row per proposed patch an off-engine fixer agent
-- is asked to produce. Lifecycle: pending -> claimed -> applied|rejected|failed
-- (or regressed, if the apply caused a sibling case to go red on the next
-- attempt). See apps/api/src/run-fix-loop.ts (awaiting_patch phase) and
-- apps/api/src/routes/fix-proposals.ts.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fix_proposals (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id            TEXT NOT NULL,                        -- the original run_group (loops.run_id)
  attempt           INT NOT NULL,                         -- which attempt of the loop opened this
  case_key          TEXT NOT NULL,
  source_file       TEXT NOT NULL,                        -- apps/api/src/catalog/<file>.ts (relative to repo root)
  status            TEXT NOT NULL DEFAULT 'pending',      -- pending|claimed|applied|rejected|failed|regressed
  classification    TEXT,                                 -- test_broken|test_data_broken|prod_defect|unknown
  rationale         TEXT,
  rationale_inputs  JSONB NOT NULL DEFAULT '{}'::jsonb,   -- the signals the agent saw (message, evidence, drift, ...)
  before_source     TEXT,
  after_source      TEXT,
  diff              TEXT,
  signature         TEXT,                                 -- hash(case_key, step_idx, status, first_assertion_line)
  commit_sha        TEXT,
  agent_id          TEXT,
  reason            TEXT,                                 -- user-visible status note (why rejected / regressed / failed)
  siblings_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,   -- {case_key: last_known_status} for the file at apply time
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at        TIMESTAMPTZ,
  completed_at      TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Serializes claim/apply per case so two schedules firing the same minute
-- cannot open two concurrent proposals for the same case.
CREATE UNIQUE INDEX IF NOT EXISTS fix_proposals_pending_per_case
  ON fix_proposals(case_key) WHERE status IN ('pending','claimed');
CREATE INDEX IF NOT EXISTS fix_proposals_run_idx ON fix_proposals(run_id);
CREATE INDEX IF NOT EXISTS fix_proposals_status_idx ON fix_proposals(status);

-- Periodic reviews share the fixer queue, but remain explicitly marked so a
-- human can distinguish routine quality suggestions from run-failure repairs.
CREATE INDEX IF NOT EXISTS fix_proposals_periodic_review_idx
  ON fix_proposals(created_at) WHERE rationale_inputs->>'source' = 'periodic_review';

-- Feedback loop (feedback-loop.ts): one row per application. The loop runs the
-- application's suite, lets the Defect Manager file reports, requests reruns of
-- the defects the implementation manager fixed, and stops once a full sweep is clean.
CREATE TABLE IF NOT EXISTS feedback_loops (
  key              TEXT PRIMARY KEY,                    -- application key
  environment_key  TEXT NOT NULL,
  state            TEXT NOT NULL DEFAULT 'stopped',     -- stopped|running|suspended
  phase            TEXT NOT NULL DEFAULT 'idle',        -- idle|sweeping|awaiting_pm|awaiting_fixes|rerunning|converged
  cycle            INT NOT NULL DEFAULT 0,
  current_run_id   TEXT,                                -- full sweep in flight
  clean_sweep      BOOLEAN NOT NULL DEFAULT false,      -- last full sweep had no failures and nothing changed since
  note             TEXT,
  last_error       TEXT,
  started_at       TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Code work (work-items.ts, docs/APP-WORK.md): a failing case whose application is at fault, or a Jira issue, that a
-- builder fixes in the application's own repository. work_item_events is the record a person reads: every step and check-in.
CREATE SEQUENCE IF NOT EXISTS work_item_key_seq;
CREATE TABLE IF NOT EXISTS work_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key              TEXT NOT NULL UNIQUE DEFAULT 'WI-' || lpad(nextval('work_item_key_seq')::text, 6, '0'),
  kind             TEXT NOT NULL,                        -- code_fix|jira_task
  application_key  TEXT NOT NULL,
  source_ref       TEXT NOT NULL,                        -- the defect's key, or the Jira issue's key
  title            TEXT NOT NULL,
  detail           JSONB NOT NULL DEFAULT '{}'::jsonb,   -- what the builder is given
  priority         INT NOT NULL DEFAULT 50,              -- lower first
  case_key         TEXT,
  environment_key  TEXT,
  defect_id        UUID REFERENCES defects(id) ON DELETE SET NULL,
  status           TEXT NOT NULL DEFAULT 'queued',       -- queued|working|awaiting_ok|needs_person|checked_in|proving|proved|cancelled
  sensitive        BOOLEAN NOT NULL DEFAULT false,       -- waits for a person's go before a worker starts
  go_by            TEXT,
  go_at            TIMESTAMPTZ,
  attempts         INT NOT NULL DEFAULT 0,
  not_before       TIMESTAMPTZ,
  worker_id        TEXT,
  claim_id         UUID,
  claimed_at       TIMESTAMPTZ,
  lease_until      TIMESTAMPTZ,
  patch            TEXT,                                 -- the finished change, while it waits for an OK
  patch_sha        TEXT,
  approved_by      TEXT,
  approved_at      TIMESTAMPTZ,
  commit_sha       TEXT,
  branch           TEXT,
  files            JSONB NOT NULL DEFAULT '[]'::jsonb,
  checks           JSONB NOT NULL DEFAULT '{}'::jsonb,
  checked_in_at    TIMESTAMPTZ,
  proof_run_id     TEXT,
  reason           TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS work_items_one_per_source ON work_items (application_key, kind, source_ref);
CREATE INDEX IF NOT EXISTS work_items_status_idx ON work_items (status, priority, created_at);
CREATE TABLE IF NOT EXISTS work_item_events (
  id            BIGSERIAL PRIMARY KEY,
  work_item_id  UUID NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  by            TEXT NOT NULL,
  event         TEXT NOT NULL,                           -- queued|started|step|checked_in|proved|…
  detail        TEXT
);
CREATE INDEX IF NOT EXISTS work_item_events_item_idx ON work_item_events (work_item_id, id);

-- ---------------------------------------------------------------------------
-- Seed baseline application (Sand Bench)
-- ---------------------------------------------------------------------------
INSERT INTO applications (key, name, description, status)
VALUES ('sand-bench', 'Sand Bench / Sandbox', 'Primary development sandbox application under test', 'active')
ON CONFLICT (key) DO NOTHING;

INSERT INTO environments (key, name, env_type, base_url, safety_policy)
VALUES (
  'local-dev',
  'Local Development',
  'localhost',
  'http://127.0.0.1:8001',
  '{"functional_smoke":"allowed","read_only_api":"allowed","write_api":"allowed","load":"approval_required","stress":"prohibited","chaos":"prohibited","destructive_db":"prohibited"}'::jsonb
)
ON CONFLICT (key) DO NOTHING;
