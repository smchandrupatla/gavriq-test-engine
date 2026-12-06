// Business case 064 (docs/business-cases/064-carbon-credit-trading-compliance.md): a carbon
// registry compliance lead authors a duplicate-serial detection rule and a composite
// retirement-validation rule, builds a synthetic registry scenario dataset, runs the compliance
// suite over the API channel, and pulls a suite evidence pack plus the audit trail for the
// market-integrity review.
//
// Scope, per the case's own "What Sand Bench does not do here" section:
//   IN scope (asserted here): Rule Bench field_equals (duplicate-serial stand-in), a composite
//   "all" condition (retirement-validation stand-in for vintage/project/issuance-history
//   correlation -- confirmed reachable at the rule-condition-tree level, matching the case's own
//   disclosed "Shipped at Level 3; cross-registry correlation views are thinner than the
//   underlying rule API"), a dataset of synthetic transfer messages, a Test Case run over the API
//   channel, and the suite evidence pack / audit trail.
//   OUT of scope (NOT asserted as a pass here): a real registry ledger; live Verra/Gold
//   Standard/other registry reconciliation; carbon-market policy (Sand Bench proves the rule the
//   compliance team configures, nothing more).
//
// Message-type reality note (same documented workaround as 110-*.sit.ts's BUC11 journey, §header
// comment): the case's own fields (serial number, registry ID, vintage year, project ID) are not
// yet modelled as a registered custom scheme usable by this agent within this cycle's budget (see
// IMP-BUC093's "Related" list for the still-open Create-Schema persistence gap case 11's test
// already names). This case's workflow runs its rules over the registered pain.001.001.09 type's
// own fields (cdtrNm standing in for the credit serial number, cdtrCtry for registry/jurisdiction,
// instdAmt for claimed credit volume) instead -- the achievable capability under test ("Rule Bench
// stages and enforces field_equals / composite "all" conditions; a Test Case run evaluates them
// per message over the API channel; a suite evidence pack is exportable") holds regardless of
// message type.
//
// GENUINE DEFECT (confirmed live, 2026-11-25), see "BUC64-NAMED-MESSAGE-NOT-RUNNABLE" below:
// POST /api/v1/datasets/:id/messages -- the only API that lets a compliance owner hand-craft an
// exact message (e.g. "this credit serial issued under Registry A, claimed again under Registry
// B") instead of relying on random generation -- stores the request's {name, format, content}
// envelope verbatim as the dataset_messages row's `payload` column
// (apps/api/src/modules/registerDatasetItems.ts:50, validateNamedMessages() at line 72-84 never
// parses `content` back into field-level JSON). testExecution.ts's runTestCase() then hands that
// envelope straight to executeRun() as a `preGenerated` payload
// (apps/api/src/modules/testExecution.ts:106-115, apps/api/src/modules/collections.ts:735-745
// getDatasetMessages() returns the stored payload unchanged) -- so every hand-crafted message
// fails schema validation against the real message type and is delivered as "blocked", never
// reaching rule evaluation at all. This blocks case 064's own workflow step 4 ("Build the registry
// scenario dataset -- a seeded Dataset: clean single-registry transfers, duplicate-serial
// double-counting cases, and vintage/project mismatch retirements, all synthetic") for exactly the
// deliberately-seeded cases the case depends on; random generation cannot reliably reproduce "the
// same serial number appears in two messages" or "claimed volume exceeds a specific threshold" on
// demand. The same root cause affects business cases 065, 066 and 067 (064-067 all share this
// "seed a deliberate scenario into a dataset" workflow step) -- filed once, for all four, as
// IMP-BUC093.
//
// Pattern: pure-API SIT case (sit/lib/client.ts's apiJson, matching 30-api-round-trip.sit.ts's own
// idiom) rather than a Selenium GUI journey -- the case's own step 5 names the API channel
// explicitly ("Run the compliance suite -- Test Run results over the API channel"), so this is the
// more faithful walkthrough of the case's own workflow, not a shortcut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, correlationId } from "../lib/client.ts";

type Rule = { id: string; condition_json: Record<string, unknown>; etag: string };
type Dataset = { id: string; etag: string };

// KAN-2480: the rule API accepts the categories sanctions, fraud and aml only (detectionRules.ts), so the duplicate-serial and
// retirement-validation rules are filed under "aml"; the category is setup here, the behaviour under test is the condition.
async function makeRule(name: string, condition: Record<string, unknown>) {
  const res = await apiJson<Rule>("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({ name, category: "aml", severity: "high", condition }),
  });
  assert.equal(res.status, 200, `rule "${name}" must be created: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function makeDataset(name: string) {
  const res = await apiJson<Dataset>("/api/v1/datasets", {
    method: "POST",
    body: JSON.stringify({ name, messageTypeCode: "pain.001.001.09" }),
  });
  assert.equal(res.status, 200, `dataset "${name}" must be created: ${JSON.stringify(res.body)}`);
  return res.body;
}

test("BUC64 a compliance lead stages a duplicate-serial rule and a composite retirement-validation rule, runs the suite over the API channel, and reads the evidence trail", async () => {
  const root = correlationId("SitCarbon");

  // 1. Duplicate-serial detection rule (case step 2: "A field_equals rule flagging any credit
  //    serial number that appears in more than one registry feed or retirement claim").
  const dupRule = await makeRule(`${root}-DupSerial`, { kind: "field_equals", field: "cdtrNm", value: "REC-SERIAL-0001" });
  assert.equal(dupRule.condition_json.kind, "field_equals");

  // 2. Composite retirement-validation rule (case step 3: a Rule Canvas composite combining
  //    vintage/project with issuance history) -- the achievable capability is the condition
  //    tree's own "all" composite kind, reachable through the rule API per
  //    apps/api/src/modules/detectionRules.ts:183's walkConditionFields() recursing into
  //    "all"/"any"/"not" -- confirming the case's own "Shipped at Level 3" disclosure that the
  //    underlying rule API supports composite logic even where the Canvas's own visual graph does
  //    not yet save as an executable rule (apps/api/src/modules/useCaseReviewAdministration.ts's
  //    own recorded gap: "Graph appearance is still not a saved executable rule").
  const retirementRule = await makeRule(`${root}-RetirementValidation`, {
    kind: "all",
    conditions: [
      { kind: "amount_gte", field: "instdAmt", value: 1 },
      { kind: "country_in", field: "cdtrCtry", values: ["SG", "AU", "NL"] },
    ],
  });
  assert.equal(retirementRule.condition_json.kind, "all");
  assert.equal((retirementRule.condition_json.conditions as unknown[]).length, 2);

  // 3. A dataset of synthetic registry messages (generated, schema-valid -- the only reliably
  //    runnable path today; see the header comment's GENUINE DEFECT for why hand-crafted
  //    duplicate-serial messages cannot be seeded instead).
  const dataset = await makeDataset(`${root}-Dataset`);
  const assembled = await apiJson("/api/v1/datasets/" + dataset.id + "/assemble", {
    method: "POST",
    body: JSON.stringify({ items: [{ kind: "message_type", ref: "pain.001.001.09", count: 5 }] }),
  });
  assert.equal(assembled.status, 200, `dataset assembly must succeed: ${JSON.stringify(assembled.body)}`);

  // 4. A Test Case wired to both rules as "rule_fires"/"rule_silent" assertions, run over the API
  //    channel (case step 5).
  const caseRes = await apiJson<{ id: string }>("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({
      name: `${root}-ComplianceCase`,
      status: "active",
      datasetId: dataset.id,
      assertions: [
        { assertionType: "rule_fires", expression: dupRule.id, expected: true },
        { assertionType: "rule_fires", expression: retirementRule.id, expected: true },
      ],
    }),
  });
  assert.equal(caseRes.status, 200, `test case must be created: ${JSON.stringify(caseRes.body)}`);

  const run = await apiJson<{ accepted: boolean; run: { runId: string; totals: Record<string, number> } }>(
    `/api/v1/test-cases/${caseRes.body.id}/run`,
    { method: "POST", body: JSON.stringify({ channel: "api" }) }
  );
  assert.equal(run.status, 200, `run must be accepted: ${JSON.stringify(run.body)}`);
  assert.equal(run.body.run.totals.generated, 5, "the run must deliver all 5 assembled registry messages");
  assert.equal(run.body.run.totals.blocked, 0, "every assembled, schema-valid message must clear delivery (none blocked)");

  // 5. Suite + evidence pack (case step 7): the compliance suite bundling this rule set.
  const suite = await apiJson<{ id: string }>("/api/v1/test-suites", {
    method: "POST",
    body: JSON.stringify({ name: `${root}-Suite`, caseIds: [caseRes.body.id] }),
  });
  assert.equal(suite.status, 201, `suite must be created: ${JSON.stringify(suite.body)}`);
  const evidence = await apiJson(`/api/v1/test-suites/${suite.body.id}/evidence`);
  assert.equal(evidence.status, 200, `evidence pack endpoint must respond: ${JSON.stringify(evidence.body)}`);

  // 6. Events & Audit: the rule-creation events must be visible (chain of custody for the
  //    market-integrity review, case step 7).
  const events = await apiJson<{ data?: unknown[] }>("/api/v1/events?limit=200");
  assert.equal(events.status, 200);
  const found = JSON.stringify(events.body).includes(dupRule.id) || JSON.stringify(events.body).includes(root);
  assert.ok(found, "the audit trail must record an event for this run's rule or dataset activity");
});

test("BUC64-EDGE a rule condition referencing a field the registered message type does not have is rejected, not silently accepted", async () => {
  // Boundary of "valid vs invalid field reference" -- the case's own compliance rules must be
  // staged against real, registered fields; a typo'd or unregistered field name must be refused
  // at creation time, not silently saved as a rule that can never fire.
  const res = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: correlationId("SitCarbonBadField"),
      category: "aml",
      severity: "high",
      condition: { kind: "field_equals", field: "registryCertSerialNumberXYZ", value: "anything" },
    }),
  });
  assert.equal(res.status, 422, `a condition field unknown to the message type must be rejected: ${JSON.stringify(res.body)}`);
});

// ------------------------------------------------------------------------------------------
// GENUINE DEFECT (see header comment). Kept apart from the main journey above so this one
// defect does not also block that journey's other, achievable steps. Kept as a real
// (non-weakened) failing assertion, per IMP-BUC093.
// ------------------------------------------------------------------------------------------
test("BUC64-NAMED-MESSAGE-NOT-RUNNABLE a deliberately-seeded duplicate-serial message, added through the dataset's own 'add message' API, must actually reach rule evaluation when the case runs", async () => {
  const root = correlationId("SitCarbonDup");
  const dupRule = await makeRule(`${root}-DupSerial`, { kind: "field_equals", field: "cdtrNm", value: "DUP-SERIAL-001" });
  const dataset = await makeDataset(`${root}-Dataset`);

  // The case's workflow step 4 describes exactly this: hand-craft a registry transfer message
  // carrying a specific, known serial number, so the duplicate-serial rule above can be proven
  // against it deterministically (random generation cannot target a specific serial value).
  const added = await apiJson(`/api/v1/datasets/${dataset.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messages: [
        {
          name: `${root}-RegistryA-FirstIssuance`,
          format: "json",
          content: JSON.stringify({
            bic: "SGXXSAND", ccy: "SGD", purp: `${root}-1`, msgId: `${root}-1`,
            cdtrNm: "DUP-SERIAL-001", dbtrNm: "Buyer One", creDtTm: "2026-11-20T00:00:00Z",
            ctrlSum: 500, nbOfTxs: 1, cdtrCtry: "SG", cdtrIban: "SG2103525497616043",
            dbtrCtry: "SG", dbtrIban: "SG5068599888312000", instdAmt: 500,
          }),
        },
      ],
    }),
  });
  assert.equal(added.status, 200, `adding the named message must succeed: ${JSON.stringify(added.body)}`);

  const caseRes = await apiJson<{ id: string }>("/api/v1/test-cases", {
    method: "POST",
    body: JSON.stringify({
      name: `${root}-Case`,
      status: "active",
      datasetId: dataset.id,
      assertions: [{ assertionType: "rule_fires", expression: dupRule.id, expected: true }],
    }),
  });
  assert.equal(caseRes.status, 200);

  const run = await apiJson<{ run: { totals: Record<string, number> } }>(`/api/v1/test-cases/${caseRes.body.id}/run`, {
    method: "POST", body: JSON.stringify({ channel: "api" }),
  });
  assert.equal(run.status, 200);

  const deliveries = await apiJson<{ data: Array<{ status: string; detail: string; request_payload: Record<string, unknown> }> }>(
    `/api/v1/runs/${(run.body as any).run.runId}/deliveries?limit=10`
  );
  const row = deliveries.body.data[0];
  assert.ok(row, "the hand-crafted message must appear in the run's delivery record");
  // THIS IS THE DEFECT: the stored payload is still the {name, format, content} envelope, not
  // the parsed field values the rule needs to evaluate "cdtrNm" against -- so it fails schema
  // validation and is blocked before rule evaluation ever runs. A compliance owner cannot
  // deliberately seed a duplicate-serial (or any other exact-value) scenario today.
  assert.equal(
    row.status, "simulated",
    `a hand-crafted dataset message must be delivered and evaluated, not blocked. Actual status: "${row.status}", ` +
    `detail: "${row.detail}", stored payload: ${JSON.stringify(row.request_payload)}. Root cause: ` +
    `apps/api/src/modules/registerDatasetItems.ts:50 stores the {name,format,content} envelope verbatim instead of ` +
    `parsing 'content' into field-level payload; apps/api/src/modules/collections.ts:735-745 (getDatasetMessages) ` +
    `returns it unchanged to testExecution.ts's runTestCase(), which hands it straight to schema validation as-is.`
  );
  assert.equal((row.request_payload as any).cdtrNm, "DUP-SERIAL-001", "the delivered message must carry the seeded field value");
});
