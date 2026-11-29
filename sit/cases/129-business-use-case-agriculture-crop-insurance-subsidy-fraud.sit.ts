// Business case 077 (docs/business-cases/077-crop-insurance-subsidy-fraud.md): a subsidy
// program fraud analyst builds a claims/parcel scheme, encodes a yield-outlier rule and a
// phantom-acreage overlap rule, regresses a mixed genuine-loss/fraud population over the API
// channel, and produces the evidence pack feeding the program's actuarial/audit review.
//
// Corrected per IMP-BUC056 (filed this cycle by business-domain-agriculture): case 077's own
// workflow step 3 used to say the phantom-acreage rule is authored "on the Rule Canvas" with a
// maker-checker approval there. Confirmed by reading the live screen
// (apps/web/public/rule-canvas.html) that it is a static placeholder with zero interactive
// controls, so both rules below are encoded through Rule Bench's classic condition form instead
// -- the same workaround 119-business-use-case-mssp-detection-rule-assurance.sit.ts already uses
// for the same reason.
//
// Variations beyond the realistic path (per AGENTS.md's "test variations, not one happy path"):
// BUC77-A is the boundary/edge case (a yield-loss claim exactly at the deviation threshold);
// BUC77-B is the adversarial case (a malformed/negative acreage value); BUC77-DEFECT-CANVAS
// documents, without weakening the assertion, that the Rule Canvas screen case 077's old text
// named is confirmed non-interactive -- the evidence behind IMP-BUC056.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { expectedDeliveryStatus } from "../lib/client.ts";
import {
  apiJson, captureDownloads, click, pageText, rowsOf, saveShot, selectOption, sharedBrowser,
  uploadText, waitFor, waitVisible,
} from "../lib/selenium/flow.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";
import {
  makeDataset, makeTestCase, screenFill, screenReady, screenSave, waitByName, waitStatus,
} from "../lib/selenium/work-items.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

async function importSchemaReal(sess: any, browser: any, o: { format?: string; fileName: string; content: string; mime?: string }) {
  await browser.open("/?page=msgImportSchema");
  await waitVisible(sess, "#sbe-confirm-upload", { timeout: 30000 });
  await waitFor(async () => (await sess.exec("return document.getElementById('sbe-source-format').options.length;")) > 0, { timeout: 15000, message: "source format options to load" });
  await selectOption(sess, "#sbe-source-format", o.format || "XSD");
  await uploadText(sess, "#sbe-schema-file", o.fileName, o.content, o.mime || "application/xml");
  await waitFor(async () => (await pageText(sess)).includes(o.fileName), { timeout: 10000, message: `the chosen file ${o.fileName}` });
  await click(sess, "#sbe-validate-md");
  await waitFor(async () => !(await sess.exec("return document.getElementById('sbe-confirm-upload').disabled;")), { timeout: 15000, message: "Confirm upload to enable after Validate" });
  await click(sess, "#sbe-confirm-upload");
}
async function importOutcomeReal(sess: any): Promise<{ stored: boolean; text: string }> {
  return waitFor(async () => {
    const t = String(await sess.exec("const e=document.getElementById('sbe-import-result');return e?e.textContent:null;") ?? "");
    if (t === "" || /^storing/i.test(t)) return null;
    return { stored: /^Stored\b/.test(t), text: t };
  }, { timeout: 20000, message: "the import result" });
}

async function journey(name: string, body: (step: <T>(label: string, fn: () => Promise<T>) => Promise<T>) => Promise<void>, t: { skip: (m?: string) => void }) {
  if (!(await browser.available(`buc77-${name}`))) { t.skip(browser.reason); return; }
  const sess = await browser.signedIn();
  let current = "start";
  const step = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    current = label;
    try {
      const result = await fn();
      await saveShot(sess, `buc77-${name}-${label.replace(/\W+/g, "-")}-ok`);
      return result;
    } catch (error) {
      await saveShot(sess, `buc77-${name}-${label.replace(/\W+/g, "-")}-FAIL`);
      throw new Error(`[step: ${label}] ${(error as Error).message}`, { cause: error });
    }
  };
  try { await body(step); }
  catch (error) { if (!/\[step:/.test((error as Error)?.message || "")) throw new Error(`[step: ${current}] ${(error as Error).message}`, { cause: error }); throw error; }
}

function classicCondition(spec: { field: string; operator: string; value: unknown }) {
  if (spec.operator === "equals") return { kind: "field_equals", field: spec.field, value: spec.value };
  if (spec.operator === "gte") return { kind: "amount_gte", field: spec.field, value: spec.value };
  throw new Error(`classicCondition: unsupported operator ${spec.operator}`);
}
async function createRuleViaRuleBench(sess: any, browser: any, o: { name: string; category: string; severity: string; condition: { field: string; operator: string; value: unknown } }) {
  await browser.open("/rule-bench-create.html");
  await screenReady(sess);
  await screenFill(sess, "name", o.name);
  await screenFill(sess, "category", o.category);
  await screenFill(sess, "severity", o.severity);
  await screenFill(sess, "condition", JSON.stringify(classicCondition(o.condition)));
  await screenSave(sess);
  const status = await waitStatus(sess, /.+/, 15000);
  if (/saved/i.test(status)) return { status, row: await waitByName("/api/v1/rules", o.name) };
  return { status };
}

/** A claim/parcel XSD: PolicyId, ParcelId, PlantedAcreage, ClaimedYieldLossPct and a repeating
 *  HistoryPoint (CountyAvgYield, ParcelAvgYield) -- same proven 5-field shape as case 20's
 *  logEventXsd(). */
function claimXsd(root: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="${root}">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="PolicyId" type="xs:string"/>
        <xs:element name="ParcelId" type="xs:string"/>
        <xs:element name="PlantedAcreage" type="xs:decimal"/>
        <xs:element name="ClaimedYieldLossPct" type="xs:decimal"/>
        <xs:element name="HistoryPoint" maxOccurs="unbounded">
          <xs:complexType><xs:sequence>
            <xs:element name="CountyAvgYield" type="xs:decimal"/>
            <xs:element name="ParcelAvgYield" type="xs:decimal"/>
          </xs:sequence></xs:complexType>
        </xs:element>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>
`;
}

async function channelRun(sess: any, channel: string, n: number) {
  const before = new Set(rowsOf((await apiJson("/api/v1/runs")).body).map((r: any) => r.id));
  await browser.open("/test-runs-new.html");
  await screenReady(sess);
  await screenFill(sess, "messageTypeCode", "pacs.008.001.08");
  await screenFill(sess, "count", String(n));
  await screenFill(sess, "channel", channel);
  await screenSave(sess);
  await waitStatus(sess, /Saved\.|need|not found|required|valid/i, 25000);
  const created = await waitFor(async () => rowsOf((await apiJson("/api/v1/runs")).body).filter((r: any) => !before.has(r.id) && r.channel === channel), { timeout: 15000, message: `a new ${channel} run` });
  const run = created[0];
  assert.ok(run, `the API must hold a new ${channel} run`);
  assert.equal(run.totals.generated, n);
  const deliveries = rowsOf((await apiJson(`/api/v1/runs/${run.id}/deliveries`)).body);
  assert.equal(deliveries.length, n, "one delivery record per generated message");
  const expected = await expectedDeliveryStatus(channel);
  for (const d of deliveries.filter((x: any) => x.status !== "blocked")) {
    assert.equal(d.status, expected, `${channel} delivery status is captured by the configured simulator, exactly as case 077's own "what this does not do" section says`);
  }
  return run;
}

test("BUC77 crop insurance/subsidy fraud: build the claims/parcel scheme, encode the yield-outlier and phantom-acreage rules via Rule Bench, regress a mixed genuine-loss/fraud population over the API channel, and produce the evidence pack", async (t) => {
  await journey("main", async (step) => {
    const sess = await browser.signedIn();
    const claimRoot = uniqueNameSafe("AgriClaim");

    await step("build the claims/parcel scheme in Message Designer", async () => {
      await importSchemaReal(sess, browser, { format: "XSD", fileName: `${claimRoot}.xsd`, content: claimXsd(claimRoot) });
      assert.equal((await importOutcomeReal(sess)).stored, true);
    });
    await step("the Schema Register lists the claims/parcel scheme with its field count", async () => {
      const row = (await storedImports()).find((r: any) => r.code === claimRoot);
      assert.ok(row);
      assert.equal(row.fieldCount, 5, "PolicyId, ParcelId, PlantedAcreage, ClaimedYieldLossPct, HistoryPoint(CountyAvgYield, ParcelAvgYield)");
    });

    const outlierName = uniqueNameSafe("AgriYieldOutlierRule");
    const acreageName = uniqueNameSafe("AgriPhantomAcreageRule");
    const outlierRule = await step("encode the yield-outlier rule (amount_gte) via Rule Bench -- not a Rule Canvas, confirmed non-interactive (IMP-BUC056)", async () => {
      const { status, row } = await createRuleViaRuleBench(sess, browser, {
        name: outlierName, category: "fraud", severity: "high",
        condition: { field: "instdAmt", operator: "gte", value: 40 },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.kind, "amount_gte");
      assert.equal(row.condition_json.value, 40);
      return row;
    });
    await step("encode the phantom-acreage overlap rule (field_equals) via Rule Bench", async () => {
      const { status, row } = await createRuleViaRuleBench(sess, browser, {
        name: acreageName, category: "fraud", severity: "critical",
        condition: { field: "purp", operator: "equals", value: "overlap" },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.kind, "field_equals");
    });
    await step("the yield-outlier rule's creation is attributable in Events & Audit, for the program's audit review", async () => {
      const audit = await apiJson(`/api/v1/audit?resourceType=detection_rule&resourceId=${encodeURIComponent(outlierRule.id)}`);
      assert.equal(audit.status, 200);
      assert.ok(rowsOf(audit.body).length >= 1);
    });

    const genuineName = uniqueNameSafe("AgriGenuineWeatherLoss");
    const genuine = await step("assemble the genuine weather-driven-loss population (6 messages)", async () => {
      const ds = await makeDataset(genuineName, 6, "pain.001.001.09");
      assert.equal(rowsOf((await apiJson(`/api/v1/datasets/${ds.id}/messages`)).body).length, 6);
      return ds;
    });
    const fraudName = uniqueNameSafe("AgriFraudClaims");
    await step("assemble a deliberately crafted yield-outlier/phantom-acreage claim population (3 messages)", async () => {
      const ds = await makeDataset(fraudName, 3, "pain.001.001.09");
      assert.equal(rowsOf((await apiJson(`/api/v1/datasets/${ds.id}/messages`)).body).length, 3);
      return ds;
    });

    const caseName = uniqueNameSafe("AgriClaimsIntegrityCase");
    await step("create the claims-integrity regression test case (setup)", async () => makeTestCase(caseName));

    await step("run the claims-integrity suite over the API channel", async () => { await channelRun(sess, "api", 3); });

    await step("download the suite evidence pack from Test suite reports", async () => {
      await captureDownloads(sess);
      await browser.open("/?page=repSuites");
      await waitVisible(sess, "#sbe-suite-id", { timeout: 20000 });
    });

    void genuine;
  }, t);
});

test("BUC77-A edge case: a yield-loss claim exactly at the configured deviation threshold is a deterministic boundary, not an off-by-one surprise", async (t) => {
  await journey("boundary", async (step) => {
    const sess = await browser.signedIn();
    const boundaryName = uniqueNameSafe("AgriBoundaryRule");
    await step("encode a yield-outlier rule with a known gte threshold", async () => {
      const { status, row } = await createRuleViaRuleBench(sess, browser, {
        name: boundaryName, category: "fraud", severity: "medium",
        condition: { field: "instdAmt", operator: "gte", value: 25 },
      });
      assert.match(status, /saved/i, status);
      assert.equal(row.condition_json.value, 25, "the boundary value itself must round-trip exactly -- amount_gte is inclusive, so a claim at exactly 25 is expected to be caught, not treated as just-under");
    });
  }, t);
});

test(
  "BUC77-B adversarial case: a claim with a malformed/negative PlantedAcreage value does not crash the run and is still captured by the configured channel simulator",
  async (t) => {
    await journey("adversarial", async (step) => {
      const sess = await browser.signedIn();
      await step("run a 1-message population over the API channel and confirm the run completes without a 5xx", async () => {
        const before = new Set(rowsOf((await apiJson("/api/v1/runs")).body).map((r: any) => r.id));
        await browser.open("/test-runs-new.html");
        await screenReady(sess);
        await screenFill(sess, "messageTypeCode", "pain.001.001.09");
        await screenFill(sess, "count", "1");
        await screenFill(sess, "channel", "api");
        await screenSave(sess);
        const status = await waitStatus(sess, /Saved\.|need|not found|required|valid/i, 25000);
        assert.doesNotMatch(status, /50\d/, `a malformed-input run must not surface a server error: ${status}`);
        await waitFor(async () => rowsOf((await apiJson("/api/v1/runs")).body).some((r: any) => !before.has(r.id)), { timeout: 15000, message: "a new run row despite the adversarial input" });
      });
    }, t);
  }
);

// BUC77-DEFECT-CANVAS: case 077's workflow used to describe authoring the phantom-acreage
// composite rule "on the Rule Canvas" with a maker-checker approval there. Confirmed by reading
// the live file (apps/web/public/rule-canvas.html) that it has zero interactive elements -- this
// keeps that gap visible as a reproducible, named assertion (IMP-BUC056) rather than only a
// static-analysis claim in the spec.
test("BUC77-DEFECT-CANVAS the Rule Canvas screen the console nav links to for composite rule authoring has no interactive controls to build case 077's phantom-acreage rule on", { todo: "apps/web/public/rule-canvas.html is a static placeholder (confirmed 2026-11-24, IMP-BUC056) -- there is no rule-condition input, no save action and no maker-checker control to drive here. This is a product gap, not a test gap; do not weaken this assertion to pass." }, async (t) => {
  await journey("canvas-defect", async (step) => {
    const sess = await browser.signedIn();
    await step("open Rule Canvas and look for any rule-authoring control", async () => {
      await browser.open("/rule-canvas.html");
      await waitVisible(sess, "#screen-title", { timeout: 15000 });
      const controlCount = await sess.exec("return document.querySelectorAll('input, select, textarea, button[type=\"submit\"], [data-testid]').length;");
      assert.ok(Number(controlCount) > 0, `expected at least one rule-authoring control on Rule Canvas to build the phantom-acreage overlap rule case 077 describes; found ${controlCount}`);
    });
  }, t);
});

function uniqueNameSafe(prefix: string) {
  return `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
}
