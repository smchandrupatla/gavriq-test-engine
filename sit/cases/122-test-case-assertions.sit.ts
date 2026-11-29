// IMP-ASRT001: a test case's assertions (phase 1: authoring/persistence; phase 2: execution-time
// evaluation) against the real, deployed stack -- the out-of-container counterpart to
// tests/assertion-evaluation.test.ts (pure logic), tests/test-execution-assertions-wiring.test.ts
// (wiring against a fake store) and tests/gui/test-case-assertions.spec.ts (authoring UI). This
// is what the GAVRIQ Test Engine registers and re-runs forever; a failure here is the formal
// defect report for this feature (docs/DEFECT-MANAGER.md), per AGENTS.md's Test Engine
// registration standing rule -- no separate filing step once it is confirmed registered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type TestCase = { id: string; etag: string; assertions?: Array<Record<string, unknown>> };
// GET /api/v1/test-cases/:id wraps its result in {data: ...}; POST returns the bare object.
type TestCaseEnvelope = { data: TestCase };
type RunOutcome = { runId: string; result: "pass" | "fail" | "blocked"; status: string };
type AssertionResultRow = { assertion_id: string; message_seq: number; actual: unknown; passed: boolean | null; verdict: "pass" | "fail" | "blocked" };
type Dataset = { id: string; etag: string };

test("a test case with an assertion the system under test cannot answer is run as 'blocked', not silently 'pass', and the real verdict is readable back through the API", async () => {
  const name = correlationId("sit-asrt001");
  // A case with no linked dataset is blocked before it ever reaches assertion evaluation
  // (runTestCase's first check) -- a real message type is needed to actually exercise the path
  // this case is for.
  const dataset = await apiJson<Dataset>("/api/v1/datasets", {
    method: "POST",
    body: JSON.stringify({ name: correlationId("sit-asrt001-ds"), messageTypeCode: "pacs.008.001.08" }),
  });
  assert.equal(dataset.status, 200, `dataset create failed: ${JSON.stringify(dataset.body)}`);
  const datasetId = dataset.body.id;

  const created = await apiJson<TestCase>("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({
      name,
      datasetId,
      objective: "IMP-ASRT001 SIT: prove an assertion's real verdict, not a guessed one",
      steps: [{ text: "Send a payment", expected: "The response says blocked", testData: "", attachments: [] }],
      assertions: [{ stepIndex: 0, assertionType: "response_field_equals", expression: "$.decision", expected: "blocked", severity: "ERROR" }],
    }),
  });
  assert.equal(created.status, 200, `create failed: ${JSON.stringify(created.body)}`);
  const id = created.body.id;
  let etag = created.body.etag;

  try {
    // Phase 1 regression: the assertion must actually persist and reload with the case, not
    // only live in the create request's own echo.
    const fetched = await apiJson<TestCaseEnvelope>(`/api/v1/test-cases/${id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.data.assertions?.length, 1, "the assertion did not persist and reload with the case");
    const assertionId = fetched.body.data.assertions![0]!.id as string;

    // Run on the "file" channel (no synchronous target configured): a response_field_equals
    // assertion has nothing to check there, so this must come back "blocked", never a silent
    // "pass" -- the exact bug a prior, now-reverted attempt on main (KAN-1995) shipped.
    const run = await apiJson<RunOutcome>(`/api/v1/test-cases/${id}/run`, { method: "POST", body: JSON.stringify({ channel: "file", count: 1 }) });
    assert.equal(run.status, 200, `run failed: ${JSON.stringify(run.body)}`);
    const outcome = (run.body as { run?: RunOutcome }).run || run.body;
    assert.equal(outcome.result, "blocked", "an assertion the channel cannot answer must block the run, not pass it");

    const runId = outcome.runId;
    const results = await apiJson<AssertionResultRow[]>(`/api/v1/runs/${runId}/assertions`);
    assert.equal(results.status, 200);
    const rows = (results.body as { data?: AssertionResultRow[] }).data || (results.body as AssertionResultRow[]);
    assert.ok(Array.isArray(rows) && rows.length >= 1, "no per-assertion result was persisted for this run");
    const mine = rows.filter((r) => r.assertion_id === assertionId);
    assert.ok(mine.length >= 1, "the run's own assertion has no persisted result row");
    assert.equal(mine[0]!.verdict, "blocked");
    assert.equal(mine[0]!.passed, null, "an unevaluable assertion must record passed = null, never true or false");
  } finally {
    const current = await apiJson<TestCaseEnvelope>(`/api/v1/test-cases/${id}`);
    if (current.status === 200) etag = current.body.data.etag;
    await apiJson(`/api/v1/test-cases/${id}`, { method: "DELETE", headers: { "if-match": etag } }).catch(() => undefined);
    await apiJson(`/api/v1/datasets/${datasetId}`, { method: "DELETE", headers: { "if-match": dataset.body.etag } }).catch(() => undefined);
  }
});
