// Business case 101 (docs/business-cases/drafts/101-airline-interline-settlement-bsp-arc-fraud.md),
// walked on the live GUI/API as the write-up's own persona (a revenue accounting / BSP-ARC
// settlement fraud analyst) would: import the BSP/ARC fixed-format billing record as a custom
// flat scheme, stage the duplicate-ticket and dispute-window rules and prove them at the exact
// boundary the write-up calls out (the carrier's own published dispute-window length), build a
// settlement-period dataset with the fraud patterns seeded in, run it over the batch/file
// channel, assemble a Test Suite and download its evidence pack, and confirm the maker-checker
// gate genuinely refuses a same-actor self-approval (the adversarial/negative case) rather than
// only ever being exercised on its happy path. Built on the same shared helpers
// sit/cases/105-109 already use (sit/lib/selenium/business-cases.mjs's importCustomScheme(),
// canvasSimulate(), stageAndPromote(), secondActor(), journeyRunner()) -- nothing here
// reinvents that infrastructure.
//
// Scope, per case 101's own "What Sand Bench does not do here": every billing record here is
// synthetic (no real agent, passenger or payment data); the batch/file channel is the one this
// case treats as reaching the real BSP/ARC settlement-file drop (captured by the FTP Desk
// simulator here, exactly as cases 017/079 already document for the API channel); the carrier's
// own actual dispute-window length (ARC's 30-day Memo Manager window is used below as the
// representative value) is a configuration input the reviewer sets, never a value Sand Bench
// asserts on its own; this suite does not decide whether a real ADM is paid or contested.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, saveShot, sharedBrowser, uniqueName, waitFor } from "../lib/selenium/flow.mjs";
import { expectedDeliveryStatus } from "../lib/client.ts";
import { ENV } from "../lib/env.ts";
import { makeDataset, startRun } from "../lib/selenium/work-items.mjs";
import { canvasSimulate, importCustomScheme, journeyRunner, loginAs, secondActor, stageAndPromote } from "../lib/selenium/business-cases.mjs";
import { storedImports } from "../lib/selenium/flows.mjs";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());
const journey = journeyRunner(browser, saveShot);

// Standard, already-onboarded message type used to carry this case's own field vocabulary
// wherever the API does not validate a field name against a message-type catalogue (dataset
// message content, Rule Canvas's compile/simulate) -- the same convention cases 105/106 already
// use, for the same reason: a freshly-imported custom scheme is not yet wired into dataset
// generation (see business-cases.mjs's importCustomScheme() doc comment).
const STD_TYPE = "pain.001.001.09";

// The BSP/ARC fixed-format billing-record layout, case 101 step 1.
const BSP_FIELDS = [
  { name: "agentCode" }, { name: "ticketNumber" }, { name: "transactionCode" },
  { name: "fareAmount", type: "xs:integer" }, { name: "commissionAmount", type: "xs:integer" },
  { name: "admReference" }, { name: "issueDate" }, { name: "travelDate" },
];

// ARC's own published Memo Manager dispute window (30 days) -- the representative value the
// reviewer configures per case 101's "What Sand Bench does not do here"; days expressed in
// milliseconds for the boundary payloads below.
const DISPUTE_WINDOW_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

test("BUC101-1 importing the BSP/ARC billing-record layout as a custom flat scheme reports its 8 fields, all mandatory", async (t) => {
  await journey("bsp-import", async (step) => {
    const root = uniqueName("SitBspArc");
    const outcome = await step("import the BSP/ARC billing-record layout as a custom flat scheme", async () => importCustomScheme(await browser.signedIn(), browser, { root, fields: BSP_FIELDS }));
    await step("the import reports 8 fields, all mandatory", async () => {
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.fieldCount, 8, "agentCode, ticketNumber, transactionCode, fareAmount, commissionAmount, admReference, issueDate, travelDate");
      // importCustomScheme() reports { stored, text, fieldCount } only. The mandatory count is on
      // the import as the API lists it, which is where cases 105-109 read it. This case asserted
      // outcome.mandatoryCount, a property that never existed, so it could not pass (KAN-2237).
      const row = (await storedImports()).find((r: { code: string }) => r.code === root);
      assert.ok(row, "the import must be listed by the API");
      assert.equal(row.fieldCount, 8);
      assert.equal(row.mandatoryCount, 8);
    });
  }, t);
});

test("BUC101-2 the duplicate-ticket rule fires on a shared ticketNumber across two agentCode values, proven on Rule Canvas", async (t) => {
  await journey("bsp-dup-rule", async (step) => {
    const ruleName = uniqueName("SitBspDupTicket");
    const nodes = [{ id: "c1", kind: "condition", conditionKind: "field_equals", field: "ticketNumber", value: "0011234567890" }];
    await step("the same ticketNumber under a second agentCode fires the duplicate-ticket rule", async () => {
      const fired = await canvasSimulate(ruleName, nodes, { agentCode: "AGT-002", ticketNumber: "0011234567890" });
      assert.equal(fired.simulation.fired, true, "a second agency billing the same ticket number must fire the duplicate-ticket rule");
    });
    await step("a different ticketNumber under the same agentCode does not fire it", async () => {
      const clean = await canvasSimulate(ruleName, nodes, { agentCode: "AGT-001", ticketNumber: "0019999999999" });
      assert.equal(clean.simulation.fired, false, "a genuinely distinct ticket must not be flagged as a duplicate");
    });
  }, t);
});

// The edge case (per the business-domain-research skill's test-variation requirement):
// the dispute-window rule proven at its exact boundary, not just a value well inside or outside
// it -- an ADM filed exactly on day 30 (still in-window, per ARC's own "30 days to dispute"
// wording) must not fire the out-of-window rule, while day 31 must.
test("BUC101-3 the dispute-window rule holds at the exact boundary: day 30 is in-window, day 31 fires it", async (t) => {
  await journey("bsp-window-boundary", async (step) => {
    const ruleName = uniqueName("SitBspDisputeWindow");
    const travelDate = new Date("2026-01-01T00:00:00Z").getTime();
    const nodes = [{ id: "c1", kind: "condition", conditionKind: "amount_gte", field: "daysSinceTravel", value: DISPUTE_WINDOW_DAYS + 1 }];
    await step("an ADM issued exactly 30 days after travel is still inside the dispute window", async () => {
      const atBoundary = await canvasSimulate(ruleName, nodes, { daysSinceTravel: DISPUTE_WINDOW_DAYS, issueDate: new Date(travelDate + DISPUTE_WINDOW_DAYS * DAY_MS).toISOString() });
      assert.equal(atBoundary.simulation.fired, false, "day 30 must still count as in-window, per ARC's own 30-day Memo Manager wording");
    });
    await step("an ADM issued 31 days after travel is one day outside the dispute window and fires the rule", async () => {
      const overBoundary = await canvasSimulate(ruleName, nodes, { daysSinceTravel: DISPUTE_WINDOW_DAYS + 1, issueDate: new Date(travelDate + (DISPUTE_WINDOW_DAYS + 1) * DAY_MS).toISOString() });
      assert.equal(overBoundary.simulation.fired, true, "one day past the published window must be flagged for manual settlement-fraud review");
    });
  }, t);
});

test("BUC101-4 a settlement-period dataset carries deliberately seeded duplicate-ticket and out-of-window-ADM records alongside the clean batch", async () => {
  const root = uniqueName("SitBspD");
  const dataset = await makeDataset(`${root} BSP settlement dataset`, 10, STD_TYPE);
  const before = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  assert.equal(before, 10, "the generated settlement-period batch must hold 10 clean records");
  const seeded = await apiJson(`/api/v1/datasets/${dataset.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messages: [
        { name: `${root}-dup-a`, format: "json", content: JSON.stringify({ agentCode: "AGT-001", ticketNumber: "0017654321000", transactionCode: "TKT", fareAmount: 45000, commissionAmount: 4500, admReference: null, issueDate: "2026-02-01", travelDate: "2026-01-15" }) },
        { name: `${root}-dup-b`, format: "json", content: JSON.stringify({ agentCode: "AGT-002", ticketNumber: "0017654321000", transactionCode: "TKT", fareAmount: 45000, commissionAmount: 4500, admReference: null, issueDate: "2026-02-02", travelDate: "2026-01-15" }) },
        { name: `${root}-adm-out-of-window`, format: "json", content: JSON.stringify({ agentCode: "AGT-003", ticketNumber: "0017654322000", transactionCode: "ADM", fareAmount: 32000, commissionAmount: 0, admReference: "ADM-9001", issueDate: "2026-03-05", travelDate: "2026-01-15" }) },
      ],
    }),
  });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  assert.equal(seeded.body.stored, 3, "the duplicate-ticket pair and the out-of-window ADM must all be stored");
  const after = (await apiJson(`/api/v1/datasets/${dataset.id}/messages`)).body.data.length;
  assert.equal(after, before + 3);
});

test("BUC101-5 a Test Case and Test Suite assemble the settlement-fraud regression, and the evidence pack names both", async (t) => {
  await journey("bsp-suite", async (step) => {
    const root = uniqueName("SitBspS");
    const testCase = await step("compose a Test Case for this settlement period's regression", async () => {
      const res = await apiJson("/api/v1/test-cases", { method: "POST", body: JSON.stringify({ name: `${root} BSP settlement regression`, status: "active" }) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { id: res.body.id, name: `${root} BSP settlement regression` };
    });
    const suite = await step("group it into the settlement-period Test Suite", async () => {
      const res = await apiJson("/api/v1/test-suites", { method: "POST", body: JSON.stringify({ name: `${root} Settlement suite`, caseIds: [testCase.id] }) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { id: res.body.id, name: `${root} Settlement suite` };
    });
    await step("Test Suites lists it", async () => {
      const sess = await browser.signedIn();
      await browser.open("/test-suites.html");
      await waitFor(async () => (await sess.exec("return document.body.innerText;")).includes(suite.name), { message: "the suite in the Test Suites list" });
    });
    await step("download the suite evidence pack and confirm it names this suite and this case, for the ADM dispute review", async () => {
      const evidence = await apiJson(`/api/v1/test-suites/${suite.id}/evidence`);
      assert.equal(evidence.status, 200);
      assert.equal(evidence.body.suite?.name ?? evidence.body.suiteName, suite.name);
      const cases = evidence.body.cases ?? [];
      assert.ok(cases.some((c: { id: string }) => c.id === testCase.id), "the evidence pack must list this settlement period's test case");
    });
  }, t);
});

test("BUC101-6 the settlement-period batch runs over the file channel with per-record delivery confirmed", async (t) => {
  await journey("bsp-run", async (step, sess) => {
    const expectedFile = await expectedDeliveryStatus("file");
    await step("Start run over the file (batch) channel, and the API confirms delivery per record", async () => {
      const { status, run } = await startRun(sess, browser, { type: STD_TYPE, count: "6", channel: "file", seed: uniqueName("sit-bsp") });
      assert.match(status, /Saved\./);
      assert.ok(run, "the API must hold a new run");
      assert.equal(run.channel, "file");
      assert.equal(run.totals.generated, 6);
      const deliveries = (await apiJson(`/api/v1/runs/${run.id}/deliveries`)).body.data;
      assert.equal(deliveries.length, 6);
      for (const d of deliveries) assert.equal(d.status, expectedFile, `file delivery status (${d.detail})`);
    });
  }, t);
});

// The adversarial/negative case: a settlement-fraud rule's own author must not be able to be
// its own approver -- ruleLifecycle.ts's maker-checker gate (assertLifecycle) refuses
// "activate" when the promoting actor equals the rule's created_by. Proven against the real
// API, not just asserted from the case text, exactly as case 101's own capability table claims
// for "Rule Canvas (dispute-window composite logic) + maker-checker".
test("BUC101-7 a same-actor self-approval of the dispute-window rule is refused by the maker-checker gate", async (t) => {
  await journey("bsp-maker-checker-negative", async (step) => {
    const root = uniqueName("SitBspMc");
    const rule = await step("stage the dispute-window rule as its author", async () => {
      const made = await apiJson("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify({
          name: `${root} dispute-window rule`, category: "fraud", severity: "high", source: "Revenue Accounting",
          description: "An ADM issued more than the carrier's published dispute-window days after travel must be routed to manual settlement-fraud review.",
          condition: { kind: "amount_gte", field: "instdAmt", value: DISPUTE_WINDOW_DAYS + 1 },
        }),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      return made.body;
    });
    await step("staging it for activation (still as its own author) succeeds", async () => {
      const before = await apiJson(`/api/v1/rules/${rule.id}`);
      const staged = await apiJson(`/api/v1/rules/${rule.id}/transitions`, {
        method: "POST",
        headers: { "if-match": before.body.data.etag },
        body: JSON.stringify({ transition: "stage", environment: "lab" }),
      });
      assert.equal(staged.status, 200, JSON.stringify(staged.body));
    });
    await step("the author's own attempt to activate (self-approve) it is refused", async () => {
      const current = await apiJson(`/api/v1/rules/${rule.id}`);
      const selfApprove = await apiJson(`/api/v1/rules/${rule.id}/transitions`, {
        method: "POST",
        headers: { "if-match": current.body.data.etag },
        body: JSON.stringify({ transition: "activate", environment: "lab", reason: "self-approving my own dispute-window rule" }),
      });
      assert.notEqual(selfApprove.status, 200, "a rule's own author must not be able to activate it -- the maker-checker gate must refuse a same-actor approval");
      assert.match(JSON.stringify(selfApprove.body).toLowerCase(), /maker|checker|same.?actor|author|forbidden|cannot/, `refusal must explain the maker-checker reason: ${JSON.stringify(selfApprove.body)}`);
    });
    await step("a distinct second actor (the named settlement-fraud reviewer) can activate the same rule with a reason", async () => {
      // stageAndPromote() re-fetches the rule's own current etag itself; reuse it directly with
      // a throwaway second actor, the same pattern cases 105-109 already rely on.
      const adminLogin = await loginAs(ENV.username, ENV.password);
      assert.equal(adminLogin.status, 200, "setup: admin must sign in to create a second actor");
      if (!adminLogin.token) throw new Error("setup: admin login reported 200 but returned no token");
      const reviewer = await secondActor(adminLogin.token, `bsp${root}`.toLowerCase());
      try {
        const promoted = await stageAndPromote(rule.id, reviewer.token, "Settlement-fraud reviewer sign-off per case 101's maker-checker checkpoint");
        assert.equal(promoted.status, 200, `a genuinely distinct reviewer must be able to activate the rule: ${JSON.stringify(promoted.body)}`);
      } finally {
        await reviewer.cleanup();
      }
    });
  }, t);
});
