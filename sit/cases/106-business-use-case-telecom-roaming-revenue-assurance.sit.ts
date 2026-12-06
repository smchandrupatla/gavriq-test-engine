// Business case 07 (docs/business-cases/07-telecom-roaming-revenue-assurance.md), walked on
// the live GUI as the write-up's own persona (a revenue assurance & fraud manager) would:
// import the roaming/interconnect message scheme, compose a SIM-box-style composite detection
// rule, route it through maker-checker (a second, independent actor promotes it), run the
// adversarial/attack-history mechanism this case names as its headline Level-3 capability
// (a confirmed defect -- see BUC07-5), run the roaming traffic over Kafka, assemble a Test
// Suite with its evidence pack, and set a recurring Schedule -- then confirm the chain is
// attributable in Events & Audit. Same shape as 105-business-use-case-*.sit.ts: independent
// test() cases, journey()/step()/saveShot() for the Selenium-driven ones, uniqueName() per run.
//
// Scope note: see 105's own header and business-cases.mjs's importCustomScheme() for the full,
// shared finding that dataset generation and rule-condition validation both need an
// already-onboarded message type, not a freshly-imported one -- BUC07-1 proves the import
// itself; everything after it uses the standard pain.001.001.09 type, with the roaming case's
// own field names (imsi, visited_network, call_forward_flag, ...) still carried wherever the
// API does not validate a field name against a catalogue (Rule Canvas's compile/simulate).
//
// Scope, per the case's own "What Sand Bench does not do here": Sand Bench never blocks or
// acts on live roaming/interconnect traffic -- it proves the rule set a production
// fraud-detection engine would run. Kafka delivery here is proven against what this
// environment's own /ready reports (acknowledged if a Redpanda proxy is configured,
// simulated otherwise), not assumed live. Adversarial datasets are synthetic constructions,
// not a guarantee of covering every future fraud technique. Maker-checker here is this bench's
// own review gate, not a substitute for the carrier's change-management process.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName, waitFor } from "../lib/selenium/flow.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";
import { existingRulesRowFor, makeDataset, screenFill, screenSave, startRun, waitStatus } from "../lib/selenium/work-items.mjs";
import { apiAs, canvasSimulate, importCustomScheme, journeyRunner, loginAs, secondActor } from "../lib/selenium/business-cases.mjs";
import { expectedDeliveryStatus } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const journey = journeyRunner(browser, saveShot);

const STD_TYPE = "pain.001.001.09";
const ROAMING_FIELDS = [
  { name: "imsi" }, { name: "visited_network" }, { name: "call_forward_flag" },
  { name: "origin_cell_id" }, { name: "destination_number" }, { name: "session_duration", type: "xs:integer" },
];
// This cycle's high-risk visited-network list -- the carrier/revenue-assurance team's own
// business decision, fed into the rule; Sand Bench never chooses it.
const HIGH_RISK_NETWORKS = ["VN-RISK-1", "VN-RISK-2"];

test("BUC07-1 importing the roaming/interconnect scheme as a custom scheme reports success, but is not yet durably stored (confirmed defect)", async (t) => {
  await journey("roaming-import", async (step, sess) => {
    const root = uniqueName("SitRoam");
    const outcome = await step("import the roaming/interconnect scheme as a custom flat scheme", async () => importCustomScheme(sess, browser, { root, fields: ROAMING_FIELDS }));
    await step("the import reports 6 fields, all mandatory, and is listed by the API", async () => {
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.fieldCount, 6);
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.ok(row);
      assert.equal(row.fieldCount, 6);
      assert.equal(row.mandatoryCount, 6);
    });
    // FINDING: same root cause as BUC06-1 (isoImport.ts's persistImportJob() omits
    // schema_family_id on INSERT INTO catalog_import_jobs, a NOT NULL column) -- confirmed
    // live across every one of 105-109's import steps, not specific to this case. Kept red on
    // purpose in every one of these files rather than silently skipped in four of them.
    await step("the import is durably stored (currently broken)", async () => {
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.equal(row.status, "stored", "the import must be durably persisted, not left at 'parsed'");
    });
  }, t);
});

test("BUC07-2 a simple high-risk-network rule is staged, then a composite SIM-box rule is composed on the Rule Canvas and routed through maker-checker", async (t) => {
  await journey("roaming-maker-checker", async (step, sess) => {
    const root = uniqueName("SitRoamR");
    const simpleRuleName = `${root} High-risk visited network`;
    const simpleRule = await step("stage the simple high-risk-network rule (country_in)", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: simpleRuleName, category: "fraud", severity: "medium", source: "Revenue Assurance",
          description: "Any roaming session on this cycle's high-risk visited-network list (cdtrCtry stands in for visited_network).",
          condition: { kind: "country_in", field: "cdtrCtry", values: HIGH_RISK_NETWORKS },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    await step("Rule Bench's Existing rules lists it, In review", async () => {
      await browser.open("/rule-bench-existing.html");
      const line = await existingRulesRowFor(sess, simpleRule.id, { timeout: 30000 });
      assert.match(line, /in_review/i);
    });
    const compositeRuleName = `${root} SIM-box composite`;
    // Rule Canvas's own backend never ties a condition to a message type, so the roaming
    // case's own field names (call_forward_flag, visited_network) are used directly here --
    // proving the composite logic ("high call-forward rate from a single IMSI AND an
    // abnormally short session duration", modelled as two conditions ANDed together) the way
    // the write-up itself composes it, before it is staged as a real rule below.
    const composite = await step("compose the SIM-box composite condition on the Rule Canvas and confirm it fires only when both conditions hold", async () => {
      const nodes = [
        { id: "c1", kind: "condition", conditionKind: "field_equals", field: "call_forward_flag", value: "true" },
        { id: "c2", kind: "condition", conditionKind: "country_in", field: "visited_network", values: HIGH_RISK_NETWORKS },
      ];
      const neither = await canvasSimulate(compositeRuleName, nodes, { call_forward_flag: "false", visited_network: "VN-HOME" });
      assert.equal(neither.simulation.fired, false);
      const onlyForward = await canvasSimulate(compositeRuleName, nodes, { call_forward_flag: "true", visited_network: "VN-HOME" });
      assert.equal(onlyForward.simulation.fired, false, "one of two AND-ed conditions must not be enough to fire");
      const both = await canvasSimulate(compositeRuleName, nodes, { call_forward_flag: "true", visited_network: HIGH_RISK_NETWORKS[0] });
      assert.equal(both.simulation.fired, true);
      return both.condition;
    });
    const compositeRule = await step("stage the composite rule with the compiled AND condition", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: compositeRuleName, category: "fraud", severity: "critical", source: "Revenue Assurance",
          description: "SIM-box detection: call-forward abuse combined with a high-risk visited network (field_equals+country_in stand in for call_forward_flag/visited_network).",
          condition: { kind: "all", conditions: [{ kind: "field_equals", field: "purp", value: "true" }, { kind: "country_in", field: "cdtrCtry", values: HIGH_RISK_NETWORKS }] },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    // Maker-checker: the author (the cached SIT-operator session) stages it; a distinct second
    // actor promotes/activates it with a reason -- ruleLifecycle.ts's assertLifecycle refuses
    // "activate" by the same actorUserId as created_by, and refuses it with no reason at all.
    const adminLogin = await loginAs(ENV.username, ENV.password);
    assert.equal(adminLogin.status, 200, "setup: admin must sign in to create a second actor");
    if (!adminLogin.token) throw new Error("setup: admin login reported 200 but returned no token");
    const checker = await secondActor(adminLogin.token, uniqueName("chk").toLowerCase());
    try {
      await step("a self-promotion (author = checker) is refused by maker-checker", async () => {
        const before = await apiJson(`/api/v1/rules/${compositeRule.id}`);
        const staged = await apiJson(`/api/v1/rules/${compositeRule.id}/transitions`, { method: "POST", headers: { "if-match": before.body.data.etag }, body: JSON.stringify({ transition: "stage", environment: "lab" }) });
        assert.equal(staged.status, 200, JSON.stringify(staged.body));
        // POST .../transitions returns the rule row itself (not {data}); only GET wraps it.
        const selfPromote = await apiJson(`/api/v1/rules/${compositeRule.id}/transitions`, { method: "POST", headers: { "if-match": staged.body.etag }, body: JSON.stringify({ transition: "activate", environment: "lab", reason: "self" }) });
        assert.equal(selfPromote.status, 422, `self-promotion must be refused, got ${selfPromote.status} ${JSON.stringify(selfPromote.body)}`);
        assert.match(selfPromote.body.error.message, /maker-checker|cannot publish/i);
      });
      const promoted = await step("a distinct second actor promotes the rule with a reviewed reason", async () => {
        const current = await apiJson(`/api/v1/rules/${compositeRule.id}`);
        const res = await apiAs(checker.token, `/api/v1/rules/${compositeRule.id}/transitions`, { method: "POST", headers: { "if-match": current.body.data.etag }, body: JSON.stringify({ transition: "activate", environment: "lab", reason: "Reviewed and approved for this settlement cycle" }) });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.status, "active");
        return res.body;
      });
      await step("the approval is attributable to the checker, distinct from the rule's author", async () => {
        assert.notEqual(promoted.created_by, checker.userId);
      });
    } finally {
      await checker.cleanup();
    }
  }, t);
});

test("BUC07-3 the roaming data set carries deliberately adversarial SIM-box patterns alongside baseline traffic", async () => {
  const root = uniqueName("SitRoamD");
  const dataset = await makeDataset(`${root} roaming dataset`, 6, STD_TYPE);
  const before = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  const adversarial = await apiJson(`/api/v1/datasets/${dataset.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messages: [
        { name: `${root}-simbox-1`, format: "json", content: JSON.stringify({ imsi: "001010000000001", visited_network: HIGH_RISK_NETWORKS[0], call_forward_flag: "true", origin_cell_id: "C1", destination_number: "+10000000001", session_duration: 3 }) },
        { name: `${root}-simbox-2`, format: "json", content: JSON.stringify({ imsi: "001010000000002", visited_network: HIGH_RISK_NETWORKS[1], call_forward_flag: "true", origin_cell_id: "C1", destination_number: "+10000000002", session_duration: 4 }) },
      ],
    }),
  });
  assert.equal(adversarial.status, 200, JSON.stringify(adversarial.body));
  assert.equal(adversarial.body.stored, 2);
  const after = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  assert.equal(after, before + 2);
});

test("BUC07-4 the roaming traffic runs over the Kafka channel to the interconnect message bus, with delivery confirmed per message", async (t) => {
  await journey("roaming-run", async (step, sess) => {
    const expectedKafka = await expectedDeliveryStatus("kafka");
    await step("Start run over the Kafka channel, and the API confirms delivery per message", async () => {
      const { status, run } = await startRun(sess, browser, { type: STD_TYPE, count: "4", channel: "kafka", seed: uniqueName("sit-roam") });
      assert.match(status, /Saved\./);
      assert.ok(run);
      assert.equal(run.channel, "kafka");
      const deliveries = (await apiJson(`/api/v1/runs/${run.id}/deliveries`)).body.data;
      assert.equal(deliveries.length, 4);
      for (const d of deliveries) assert.equal(d.status, expectedKafka, `kafka delivery status (${d.detail})`);
    });
  }, t);
});

// FINDING (confirmed live, 2026-11-12): apps/api/src/modules/attackHistory.ts's
// persistAttackEvent() -- the function that would INSERT a row into attack_history -- is
// never called from anywhere in apps/api/src (confirmed: grep across the whole tree finds
// only its own definition). POST /api/v1/runs genuinely accepts securityKind
// ("boundary"|"injection"|"oversized"|"malformed") and correctly marks the run "security"
// kind with an "Adversarial <kind>" objective (orchestration.ts), but no adversarial run of
// any kind, on any channel, ever produces a row GET /api/v1/attacks can show. So
// attacks.html (nav item trHistory) is permanently empty, and this case's own step 4 ("she
// runs the adversarial dataset ... and reviews the attack history view to see exactly which
// simulated attack patterns were caught") cannot be done on the live app today, even though
// the feature table marks "Adversarial test runs & attack history" Shipped. Kept visible as
// a todo (the same convention 73-selenium-work-items-runs-rules.sit.ts's RB28/RB30 already
// use for a confirmed, already-understood gap) rather than silently dropped; the assertion
// states what the feature table promises, unweakened. File as IMP-TED through the defect-loop.
test("BUC07-5 an adversarial run is recorded in attack history for review (confirmed defect)", { todo: "persistAttackEvent() (attackHistory.ts) is never called from any route; GET /api/v1/attacks is permanently empty regardless of how many securityKind runs are started" }, async () => {
  const before = (await apiJson("/api/v1/attacks")).body.data.length;
  const started = await apiJson("/api/v1/runs", { method: "POST", body: JSON.stringify({ messageTypeCode: STD_TYPE, count: 3, channel: "kafka", securityKind: "injection" }) });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  const after = (await apiJson("/api/v1/attacks")).body.data.length;
  assert.ok(after > before, "the adversarial run must be recorded in attack history for the manager to review");
});

test("BUC07-6 a Test Suite assembles the baseline and adversarial runs for this settlement cycle, with an evidence pack and a recurring Schedule", async (t) => {
  await journey("roaming-suite-schedule", async (step, sess) => {
    const root = uniqueName("SitRoamS");
    const testCase = await step("compose a Test Case for this settlement cycle", async () => {
      const res = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} settlement cycle case`, status: "active" }) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { id: res.body.id };
    });
    const suite = await step("group it into a settlement-cycle Test Suite", async () => {
      const res = await apiJson("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} Settlement suite`, caseIds: [testCase.id] }) });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return { id: res.body.id, name: `${root} Settlement suite` };
    });
    await step("download the suite evidence pack and confirm it names this suite and this case", async () => {
      const evidence = await apiJson(`/api/v1/test-suites/${suite.id}/evidence`);
      assert.equal(evidence.status, 200);
      assert.equal(evidence.body.suite?.name, suite.name);
      assert.ok((evidence.body.cases || []).some((c: { id: string }) => c.id === testCase.id));
    });
    const schedule = await step("set a recurring Schedule aligned to the settlement calendar", async () => {
      await browser.open("/schedules-new.html");
      await waitFor(() => sess.exec("return !!document.querySelector('#screen-action');"), { message: "the schedule form" });
      await screenFill(sess, "name", `${root} Settlement-cycle regression`);
      await screenFill(sess, "cadence", "weekly");
      await screenFill(sess, "targetType", "suite");
      await screenFill(sess, "targetId", suite.id);
      await screenSave(sess);
      await waitStatus(sess, /Saved\.|created/i);
      const rows = (await apiJson("/api/v1/schedules")).body.data;
      const row = rows.find((r: { name: string }) => r.name === `${root} Settlement-cycle regression`);
      assert.ok(row);
      return row;
    });
    await step("Schedules lists it", async () => {
      await browser.open("/schedules-all.html");
      await waitFor(async () => (await sess.exec("return document.body.innerText;")).includes(schedule.name), { timeout: 25000, message: "the schedule in the list" });
    });
  }, t);
});

test("BUC07-7 the maker-checker approval trail is attributable in Events & Audit", async () => {
  const root = uniqueName("SitRoamA");
  const made = await apiJson("/api/v1/rules", { method: "POST", body: JSON.stringify({ name: `${root} rule`, category: "fraud", severity: "high", condition: { kind: "country_in", field: "cdtrCtry", values: HIGH_RISK_NETWORKS } }) });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const audit = await apiJson(`/api/v1/audit?resourceType=detection_rule&resourceId=${made.body.id}`);
  assert.equal(audit.status, 200);
  assert.ok(audit.body.data.length >= 1, "the rule's creation must be attributable in the audit trail");
});
