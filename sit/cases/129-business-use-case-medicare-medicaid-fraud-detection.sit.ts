// Business case 046 (docs/business-cases/046-medicare-medicaid-fraud-detection.md): a
// program-integrity analyst builds a Medicare/Medicaid claim scheme, encodes an upcoding rule
// and an excessive-service-frequency rule in Rule Bench, stages the frequency rule via
// maker-checker, builds a synthetic claim population mixing clean and upcoded/outlier claims,
// composes and runs the program-integrity suite over the file channel, and produces the
// evidence pack for a program-integrity referral.
//
// Scoped to case 046's own "What Sand Bench does not do here" (as corrected by this cycle's
// healthcare business-domain agent run, 2026-11-24, IMP-BUC111): no real beneficiary/provider
// data is used anywhere; the phantom-billing rule described in the case's own step 3 is a
// confirmed, reproducible capability gap (not a GUI gap) -- it needs a cross-dataset absence
// check against a separate eligibility/encounter record set, which no Rule Bench condition
// kind supports. That gap is proven directly below (BUC46-GAP), not worked around.
//
// Three test() blocks, per AGENTS.md's "test variations, not one happy path" rule:
//  - BUC46 (realistic path): the full scheme -> rules -> dataset -> suite -> evidence flow.
//  - BUC46-EDGE (boundary): the amount_gte leaf's documented inclusive lower boundary
//    ("the given value itself matches", apps/api/src/modules/ruleEngine/kinds.ts
//    COMPARE_OPERATOR_HELP.gte) is exercised at value-1 (no match), value (match) and
//    value+1 (match), live against the wizard's own "Test rule" compute endpoint.
//  - BUC46-GAP (adversarial/negative): a literal attempt to author the phantom-billing rule
//    as scoped -- a condition kind that can express "no matching record in a separate
//    dataset" -- is submitted to POST /api/v1/rules and must be rejected. This is the genuine
//    capability gap IMP-BUC111 files, proven live rather than only asserted from reading the
//    source.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson } from "../lib/client.ts";
import { saveShot, sharedBrowser, uniqueName } from "../lib/selenium/flow.mjs";
import {
  attemptSuiteEvidencePack, authorCaseRule, composeCaseSuite, confirmAudit, confirmEvidencePackCapability,
  createCaseTestCase, importCaseScheme, publishCaseDataset, runCaseSuite, scheduleCaseSuite, stageCaseRule,
} from "../lib/selenium/business-case-flow.mjs";
import { leaf } from "../lib/selenium/rule-wizard.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc46-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try { return await fn(); }
    catch (error) {
      await saveShot(sess, `buc46-${name}-${label.replace(/\W+/g, "-").slice(0, 60)}`);
      (error as Error).message = `[step: ${label}] ${(error as Error).message}`;
      throw error;
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error).message)) (error as Error).message = `[step: ${current}] ${(error as Error).message}`; throw error; }
}

test("BUC-46 Medicare/Medicaid fraud detection: scheme to evidence pack, end to end (realistic path)", async (t) => {
  await journey("fraud-rules", async (step) => {
    const sess = await browser.signedIn();
    const startedAt = Date.now();
    const root = uniqueName("SitMcaid");
    const suiteName = `Program integrity regression ${root}`;

    const scheme = await importCaseScheme(step, sess, browser, {
      root,
      fields: [
        { name: "ProviderNpi", type: "xs:string" },
        { name: "ProcedureCode", type: "xs:string" },
        { name: "DiagnosisCode", type: "xs:string" },
        { name: "BilledAmount", type: "xs:decimal" },
        { name: "UnitsOfService", type: "xs:decimal" },
        { name: "DateOfService", type: "xs:string" },
      ],
    });

    const dataset = await publishCaseDataset(step, sess, browser, { tile: root, name: `Definition ${root}`, messages: 12 });

    const upcodingRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `upcoding-level-mismatch ${root}`, category: "fraud", severity: "high",
      description: "A billed procedure-code level inconsistent with the documented diagnosis complexity.",
      condition: leaf("/ProcedureCode", "string", "equals", "UPC-9999"),
      expectCondition: { kind: "field_equals", field: "ProcedureCode", value: "UPC-9999" },
    });
    await stageCaseRule(step, upcodingRule);

    const frequencyRule = await authorCaseRule(step, browser, {
      schemeFragment: root, name: `excessive-service-frequency ${root}`, category: "fraud", severity: "medium",
      description: "Units of service billed above a clinically-plausible frequency threshold for one date of service.",
      condition: leaf("/UnitsOfService", "number", "gte", 20),
      expectCondition: { kind: "amount_gte", field: "UnitsOfService", value: 20 },
    });
    await step("the excessive-service-frequency rule is routed through maker-checker (case 046's own checkpoint)", async () => {
      await stageCaseRule(step, frequencyRule);
    });

    const outlierCase = await createCaseTestCase(step, sess, browser, {
      name: `Upcoded and frequency-outlier claim ${root}`,
      testData: "ProcedureCode UPC-9999 (upcoded), UnitsOfService 30 (above threshold), BilledAmount 4200 -- must trigger both the upcoding and frequency rules.",
      datasetId: dataset.id,
    });
    const cleanCase = await createCaseTestCase(step, sess, browser, {
      name: `Routine clean claim ${root}`,
      testData: "ProcedureCode 99213 (routine), UnitsOfService 1, BilledAmount 180 -- must adjudicate clean with no rule firing.",
      datasetId: dataset.id,
    });

    const suite = await composeCaseSuite(step, sess, browser, { name: suiteName, caseIds: [outlierCase.id, cleanCase.id] });

    await runCaseSuite(step, sess, browser, { suite, connectionFragment: "Dummy reporting hub", expectedCaseCount: 2 });

    await attemptSuiteEvidencePack(step, sess, browser, { suiteId: suite.id });
    await confirmEvidencePackCapability(step, suite.id);

    await scheduleCaseSuite(step, sess, browser, { name: `Program integrity screening schedule ${root}`, suiteId: suite.id, connectionFragment: "Dummy reporting hub" });

    await confirmAudit(step, { action: "biz.rule.created", sinceMs: startedAt });

    console.log(`BUC46 assets created this run: scheme=${scheme.code} dataset=${dataset.id} rules=${upcodingRule.id},${frequencyRule.id} suite=${suite.id}`);
  }, t);
});

test("BUC-46-EDGE the excessive-service-frequency rule's amount_gte boundary is inclusive, exactly as documented (edge case)", async (t) => {
  await journey("frequency-boundary", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitMcaidEdge");

    const scheme = await importCaseScheme(step, sess, browser, {
      root,
      fields: [{ name: "UnitsOfService", type: "xs:decimal" }],
    });

    const threshold = 20;
    const condition = leaf("/UnitsOfService", "number", "gte", threshold);

    const sampleFor = (units: number) => `<?xml version="1.0" encoding="UTF-8"?><${scheme.code}><UnitsOfService>${units}</UnitsOfService></${scheme.code}>`;

    await step("units_of_service one below the threshold does not match (open lower bound)", async () => {
      const res = await apiJson("/api/v1/rules/test-sample", {
        method: "POST",
        body: JSON.stringify({ schemaJobId: scheme.row.id, condition, sample: { format: "xml", content: sampleFor(threshold - 1) } }),
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const data = (res.body as any).data;
      assert.equal(data.matched, false, `units_of_service=${threshold - 1} must not match gte ${threshold}`);
    });

    await step("units_of_service exactly at the threshold matches (gte is inclusive -- COMPARE_OPERATOR_HELP.gte: \"the given value itself matches\")", async () => {
      const res = await apiJson("/api/v1/rules/test-sample", {
        method: "POST",
        body: JSON.stringify({ schemaJobId: scheme.row.id, condition, sample: { format: "xml", content: sampleFor(threshold) } }),
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const data = (res.body as any).data;
      assert.equal(data.matched, true, `units_of_service=${threshold} (the boundary value itself) must match gte ${threshold}`);
    });

    await step("units_of_service one above the threshold matches", async () => {
      const res = await apiJson("/api/v1/rules/test-sample", {
        method: "POST",
        body: JSON.stringify({ schemaJobId: scheme.row.id, condition, sample: { format: "xml", content: sampleFor(threshold + 1) } }),
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const data = (res.body as any).data;
      assert.equal(data.matched, true, `units_of_service=${threshold + 1} must match gte ${threshold}`);
    });
  }, t);
});

// ------------------------------------------------------------------------------------------
// BUC46-GAP: case 046's own scenario step 3 ("Author the phantom-billing rule -- A rule
// flagging a billed service with no matching eligibility/encounter record for that
// beneficiary and date of service") describes a cross-dataset absence check: a claim record
// is flagged when a SEPARATE eligibility/encounter record set has no matching row for the
// same beneficiary and date of service. No condition kind judges across two different
// message types or datasets -- every leaf (field_equals, amount_gte, country_in, country_
// not_in, compare, geography) reads fields on one message, and aggregate (sequence.ts:91-142)
// only ever returns a count/sum/distinctCount of the SAME message shape within a window,
// never a lookup against a different record set. Confirmed live below: the only way to name
// "match against a different record set" as a kind is to invent one, and the API rejects it
// with kinds.ts's own unknownKindMessage() text. This is a permanent regression proving the
// documented gap stays visible -- not a test defect to be loosened, per IMP-BUC111.
// ------------------------------------------------------------------------------------------
test("BUC-46-GAP the phantom-billing rule as scoped (cross-dataset absence check) cannot be authored -- confirmed, permanent regression for IMP-BUC111", async () => {
  const res = await apiJson("/api/v1/rules", {
    method: "POST",
    body: JSON.stringify({
      name: `phantom-billing-no-encounter ${Date.now()}`,
      category: "fraud",
      severity: "high",
      description: "Flag a billed service with no matching eligibility/encounter record for that beneficiary and date of service.",
      condition: { kind: "identifier_match", field: "member_id", against: "encounter_dataset" },
    }),
  });
  assert.equal(res.status, 422, `expected the invented cross-dataset condition kind to be rejected; got ${res.status}: ${JSON.stringify(res.body)}`);
  const message = String((res.body as any)?.error?.message || "");
  assert.match(
    message,
    /condition\.kind must be amount_gte, country_in, country_not_in, field_equals, all, any, or not, or one of compare, geography, aggregate/,
    `expected kinds.ts's own unknownKindMessage() text, got: ${message}`
  );
});
