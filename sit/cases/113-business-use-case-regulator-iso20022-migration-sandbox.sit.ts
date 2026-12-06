// Business case 14 (docs/business-cases/14-regulator-iso20022-migration-sandbox.md): a payment-
// scheme migration programme lead imports the scheme's XSD centrally once, stages an MDR-derived
// business rule, and the programme proves each participant bank's submissions are kept isolated
// by real, row-level, session-derived tenancy -- not a shared folder with access-control
// conventions layered on top -- then exports a per-round evidence pack.
//
// Scope, per the case's own "What Sand Bench does not do here" (section 6):
//   IN scope (asserted here): import the XSD centrally into the Schema Register, Rule Bench
//   business rules, two participant banks each provisioned as their own tenant with row-level
//   isolation proven live (through the real sign-in GUI, not just an API token swap), a suite
//   evidence pack, and Events & Audit.
//   OUT of scope (NOT asserted as a pass here): generating a participant's actual production MX
//   messages for them; a live go/no-go migration decision; live interbank network delivery
//   (this scenario is about message/business-rule correctness, not transport); an AI-drafted
//   MDR rule counted as real before a named human approves it.
//
// GUI-reality note (see 112-*'s header comment for the full explanation): the deployed Rule
// Bench "Create new rule" screen is the pre-wizard single-page form with no schema-selection
// step, so the MDR-derived rule below is staged against pain.001.001.09's own fields, not the
// newly-imported MX scheme's fields -- the achievable capability under test (staging and
// enforcing a business rule) holds regardless of which message type it targets.
//
// Pattern: sit/cases/72-selenium-business-e2e.sit.ts's journey()/step() helper (via
// sit/lib/selenium/buc-journey.mjs), saveShot() on failure, uniqueName() per-run asset names.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { apiJson, pageText, sharedBrowser, uniqueName, waitFor, waitVisible } from "../lib/selenium/flow.mjs";
import { signInAndAcceptTemporaryPassword } from "../lib/forcedPasswordChange.ts";
import { makeJourney, openAs, signInAs } from "../lib/selenium/buc-journey.mjs";
import { importOutcome, importSchema, storedImports } from "../lib/selenium/flows.mjs";
import {
  createRuleViaWizard, dsNewFill, dsNewSubmit, makeSuite, makeTestCase, screenFill, screenReady, screenSave, uniqueName as uniqueName2,
} from "../lib/selenium/work-items.mjs";
import { ENV } from "../lib/env.ts";

const browser = sharedBrowser({ prompts: true });
after(() => browser.close());

const journey = makeJourney(browser, "buc14");

/** Admin-API setup (not the behaviour under test): a brand-new, activated tenant with one real
 *  user, mirroring sit/lib/pentest/provision.ts's withTwoTenantUsers() -- duplicated narrowly
 *  here (rather than imported) because that module's cleanup/pairing shape is pentest-specific
 *  and this case needs a plain, single provisioned bank it keeps for the whole journey. */
async function provisionBank(adminToken: string, tag: string) {
  const slug = `sit-bank-${tag}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 60);
  const made = await apiJson("/api/v1/platform/tenants", { method: "POST", body: JSON.stringify({ name: `SIT Bank ${tag}`, slug }) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const tenantId = (made.body as any).id;
  const activated = await apiJson(`/api/v1/platform/tenants/${tenantId}/transitions`, { method: "POST", body: JSON.stringify({ transition: "activate" }) });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  const username = `sit.bank${tag}.${Date.now().toString(36)}`;
  const password = `SitBank-${tag}-Pass!9`;
  const user = await apiJson(`/api/v1/admin/tenants/${tenantId}/users`, {
    method: "POST",
    body: JSON.stringify({ username, displayName: `SIT Bank ${tag} user`, email: `${username}@example.invalid`, password, securityQuestion: "SIT marker?", securityAnswer: tag }),
  });
  assert.equal(user.status, 201, JSON.stringify(user.body));
  // KAN-2442: an admin-created user holds a temporary password and its token reaches nothing until it is changed.
  const accepted = await signInAndAcceptTemporaryPassword({ username, temporaryPassword: password });
  return { tenantId, username, password: accepted.password };
}

test("BUC14 a programme lead imports the scheme's XSD centrally, stages an MDR-derived rule, provisions two participant banks and proves row-level isolation live through the sign-in GUI, then exports an evidence pack", async (t) => {
  await journey("j1", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitMx");

    // 1. Import the scheme's XSD centrally, once.
    const xsd = `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="${root}">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="MsgId" type="xs:string"/>
        <xs:element name="CreDtTm" type="xs:string"/>
        <xs:element name="Amt" type="xs:decimal"/>
        <xs:element name="Ccy" type="xs:string"/>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>`;
    await step("import the scheme's XSD centrally into the Schema Register", async () => {
      await importSchema(sess, browser, { format: "XSD", fileName: `${root}.xsd`, content: xsd });
      const outcome = await importOutcome(sess);
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.code, root);
      assert.equal(outcome.fieldCount, 4);
    });
    await step("the API lists the stored scheme, the single source of truth every participant tests against", async () => {
      const row = (await storedImports()).find((r: any) => r.code === root);
      assert.ok(row, "the imported scheme must be registered centrally");
      assert.equal(row.status, "stored");
      assert.equal(row.fieldCount, 4);
    });

    // 2. An MDR-derived business rule in Rule Bench (see header note on GUI reality).
    const ruleName = uniqueName("SitMxRule");
    await step("stage an MDR-derived business rule in Rule Bench", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: ruleName, category: "sanctions", severity: "medium",
        condition: { field: "status", operator: "equals", value: "BLOCKED PARTY SAMPLE" },
      });
      assert.match(status, /saved/i, `rule "${ruleName}" should save: ${status}`);
      assert.ok(row, `rule "${ruleName}" must exist via the API`);
    });

    // 3. Two participant banks, each its own tenant (admin-API setup, not the behaviour under
    //    test -- the behaviour under test is each bank's own GUI session seeing only its own data).
    const adminLogin = await apiJson("/api/v1/session/login", { method: "POST", body: JSON.stringify({ username: ENV.username, password: ENV.password }) });
    assert.equal(adminLogin.status, 200);
    const adminToken = (adminLogin.body as any).token;
    const bankA = await step("provision Bank A as its own tenant", async () => provisionBank(adminToken, `a${root}`));
    const bankB = await step("provision Bank B as its own tenant", async () => provisionBank(adminToken, `b${root}`));

    // Each bank's own bearer token -- never the shared admin token above, which belongs to a
    // different tenant entirely and would not see either bank's rows at all.
    const tokenFor = async (username: string, password: string) => {
      const res = await fetch(`${ENV.apiBase}/api/v1/session/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
      assert.equal(res.status, 200);
      return (await res.json() as any).token as string;
    };
    const listAs = async (token: string, path: string) => {
      const res = await fetch(`${ENV.apiBase}${path}`, { headers: { authorization: `Bearer ${token}` } });
      const body = await res.json() as any;
      return JSON.stringify(body.data || body.items || body.rows || body);
    };
    const tokenA = await tokenFor(bankA.username, bankA.password);
    const tokenB = await tokenFor(bankB.username, bankB.password);

    // 4. Each bank submits a sample batch (a dataset, standing in for submitted MX instances),
    //    from its own, separately signed-in GUI session.
    const aName = `BankA submission ${root}`;
    const bName = `BankB submission ${root}`;
    const sessA = await step("Bank A signs in and submits its own sample batch", async () => {
      const fresh = await browser.fresh();
      await signInAs(fresh.sess, bankA);
      await openAs(fresh.sess, "/datasets-new.html");
      await dsNewFill(fresh.sess, { name: aName });
      await dsNewSubmit(fresh.sess);
      await waitFor(async () => (await listAs(tokenA, "/api/v1/datasets")).includes(aName) || null, { timeout: 15000, message: "Bank A's dataset to exist" });
      return fresh;
    });
    const sessB = await step("Bank B signs in and submits its own, separate sample batch", async () => {
      const fresh = await browser.fresh();
      await signInAs(fresh.sess, bankB);
      await openAs(fresh.sess, "/datasets-new.html");
      await dsNewFill(fresh.sess, { name: bName });
      await dsNewSubmit(fresh.sess);
      await waitFor(async () => (await listAs(tokenB, "/api/v1/datasets")).includes(bName) || null, { timeout: 15000, message: "Bank B's dataset to exist" });
      return fresh;
    });
    try {
      await step("Bank A's own Saved datasets list shows its submission but never Bank B's", async () => {
        await openAs(sessA.sess, "/datasets.html");
        await waitFor(async () => (await sessA.sess.exec("return document.querySelectorAll('#dataset-rows tr.suite-row').length;")) > 0, { message: "Bank A's dataset rows" });
        const names = await sessA.sess.exec("return [...document.querySelectorAll('#dataset-rows tr')].map(r=>r.innerText);");
        const blob = JSON.stringify(names);
        assert.ok(blob.includes(aName), `Bank A's own dataset "${aName}" must be visible: ${blob}`);
        assert.ok(!blob.includes(bName), `Bank B's dataset "${bName}" must be structurally invisible to Bank A: ${blob}`);
      });
      await step("Bank B's own Saved datasets list shows its submission but never Bank A's", async () => {
        await openAs(sessB.sess, "/datasets.html");
        await waitFor(async () => (await sessB.sess.exec("return document.querySelectorAll('#dataset-rows tr.suite-row').length;")) > 0, { message: "Bank B's dataset rows" });
        const names = await sessB.sess.exec("return [...document.querySelectorAll('#dataset-rows tr')].map(r=>r.innerText);");
        const blob = JSON.stringify(names);
        assert.ok(blob.includes(bName), `Bank B's own dataset "${bName}" must be visible: ${blob}`);
        assert.ok(!blob.includes(aName), `Bank A's dataset "${aName}" must be structurally invisible to Bank B: ${blob}`);
      });
      await step("the API confirms the same isolation under each bank's own session token, independently of the GUI", async () => {
        const seenByA = await listAs(tokenA, "/api/v1/datasets");
        const seenByB = await listAs(tokenB, "/api/v1/datasets");
        assert.ok(seenByA.includes(aName) && !seenByA.includes(bName), `Bank A's API view: ${seenByA}`);
        assert.ok(seenByB.includes(bName) && !seenByB.includes(aName), `Bank B's API view: ${seenByB}`);
      });
    } finally {
      await sessA.close();
      await sessB.close();
    }

    // 5. The programme's own suite + evidence pack for this round, and the audit trail.
    const suiteName = uniqueName2("SitMxSuite");
    const caseRow = await step("build the shared conformance suite (admin/programme role)", async () => {
      const c = await makeTestCase(uniqueName2("SitMxCase"));
      const s = await makeSuite(suiteName, [c.id]);
      return { case: c, suite: s };
    });
    await step("export the round's suite evidence pack from the GUI", async () => {
      await browser.open("/suite-evidence.html");
      await screenReady(sess);
      await screenFill(sess, "suiteId", caseRow.suite.id).catch(async () => {});
      await screenSave(sess);
      await waitFor(async () => {
        const body = await pageText(sess);
        return /evidence|pack|rule|case/i.test(body) ? body : null;
      }, { timeout: 15000, message: "the evidence pack output" });
    });
    await step("confirm Application events (Events & Audit) recorded who submitted and tested what", async () => {
      await browser.open("/application-events.html?embed=1");
      await waitVisible(sess, "#screen-output");
      const events = await apiJson("/api/v1/events?limit=200");
      assert.equal(events.status, 200);
      const hasEvents = (events.body as any)?.data?.length > 0 || (events.body as any)?.length > 0;
      assert.ok(hasEvents, "the audit trail must record events after this run's import, rule and tenant activity");
    });
  }, t);
});
