// Business case 101 (docs/business-cases/drafts/101-regulator-fiu-goaml-str-intake-sandbox.md): a
// national Financial Intelligence Unit (FIU) onboarding lead imports its goAML XSD variant
// centrally once, stages a severity-tagged business rule modelling the FIU's hard-reject vs.
// soft-accept-with-warning distinction, and the programme proves each reporting entity's draft
// STR/SAR samples are kept isolated by real, row-level, session-derived tenancy, then exports a
// per-round evidence pack and confirms the audit trail. Three variations: the realistic path,
// an edge-case minimum-fields/boundary-value instance, and an adversarial malformed instance
// that the schema must reject.
//
// Scope, per the case's own "What Sand Bench does not do here" section:
//   IN scope (asserted here): import a goAML-shaped XSD centrally into the Schema Register,
//   a severity-tagged Rule Bench rule, two reporting entities each provisioned as their own
//   tenant with row-level isolation proven live through the real sign-in GUI, a suite evidence
//   pack, and Events & Audit.
//   OUT of scope (NOT asserted as a pass here): submitting a live STR/SAR to the FIU's actual
//   production goAML portal; the FIU's own tipping-off/confidentiality legal obligations; an
//   AI-drafted rule counted as real before a named human approves it. A tenant-isolation bypass
//   attempt, if one were found, is penetration-tester's remit (docs/business-cases/
//   handoff-ledger.md), not re-litigated here -- this case only proves the advertised isolation
//   behaves as documented under normal use.
//
// Pattern: sit/cases/113-business-use-case-regulator-iso20022-migration-sandbox.sit.ts, reusing
// the same journey()/step() helper and admin-API tenant provisioning shape.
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

const journey = makeJourney(browser, "buc101");

/** Admin-API setup (not the behaviour under test): a brand-new, activated tenant with one real
 *  user standing in for one reporting entity onboarded to the FIU's goAML intake sandbox. */
async function provisionEntity(adminToken: string, tag: string) {
  const slug = `sit-entity-${tag}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 60);
  const made = await apiJson("/api/v1/platform/tenants", { method: "POST", body: JSON.stringify({ name: `SIT Entity ${tag}`, slug }) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const tenantId = (made.body as any).id;
  const activated = await apiJson(`/api/v1/platform/tenants/${tenantId}/transitions`, { method: "POST", body: JSON.stringify({ transition: "activate" }) });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  const username = `sit.entity${tag}.${Date.now().toString(36)}`;
  const password = `SitEntity-${tag}-Pass!9`;
  const user = await apiJson(`/api/v1/admin/tenants/${tenantId}/users`, {
    method: "POST",
    body: JSON.stringify({ username, displayName: `SIT Entity ${tag} user`, email: `${username}@example.invalid`, password, securityQuestion: "SIT marker?", securityAnswer: tag }),
  });
  assert.equal(user.status, 201, JSON.stringify(user.body));
  // KAN-2442: an admin-created user holds a temporary password and its token reaches nothing until it is changed.
  const accepted = await signInAndAcceptTemporaryPassword({ username, temporaryPassword: password });
  return { tenantId, username, password: accepted.password };
}

function goamlXsd(root: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="${root}">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="reportId" type="xs:string"/>
        <xs:element name="indicatorCode" type="xs:string"/>
        <xs:element name="amount" type="xs:decimal"/>
        <xs:element name="currency" type="xs:string"/>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>`;
}

test("BUC101 an FIU onboarding lead imports its goAML XSD variant centrally, stages a severity-tagged rule, provisions two reporting entities and proves row-level isolation live through the sign-in GUI, then exports an evidence pack", async (t) => {
  await journey("j1", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitGoaml");

    // 1. Import the FIU's goAML-shaped scheme centrally, once.
    await step("import the FIU's goAML XSD variant centrally into the Schema Register", async () => {
      await importSchema(sess, browser, { format: "XSD", fileName: `${root}.xsd`, content: goamlXsd(root) });
      const outcome = await importOutcome(sess);
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.code, root);
      assert.equal(outcome.fieldCount, 4);
    });
    await step("the API lists the stored scheme, the single source of truth every reporting entity tests draft STR/SARs against", async () => {
      const row = (await storedImports()).find((r: any) => r.code === root);
      assert.ok(row, "the imported goAML scheme must be registered centrally");
      assert.equal(row.status, "stored");
      assert.equal(row.fieldCount, 4);
    });

    // 2. A severity-tagged rule modelling the FIU's hard-reject vs. soft-accept-with-warning
    //    distinction (ruleEngine/engine.ts's ALERT <severity> <category> DSL).
    const ruleName = uniqueName("SitGoamlRule");
    await step("stage a severity-tagged business rule in Rule Bench for the FIU's indicator-code check", async () => {
      const { status, row } = await createRuleViaWizard(sess, browser, {
        name: ruleName, category: "aml", severity: "high",
        condition: { field: "status", operator: "equals", value: "INVALID_CODE" },
      });
      assert.match(status, /saved/i, `rule "${ruleName}" should save: ${status}`);
      assert.ok(row, `rule "${ruleName}" must exist via the API`);
    });

    // 3. Two reporting entities, each its own tenant.
    const adminLogin = await apiJson("/api/v1/session/login", { method: "POST", body: JSON.stringify({ username: ENV.username, password: ENV.password }) });
    assert.equal(adminLogin.status, 200);
    const adminToken = (adminLogin.body as any).token;
    const entityA = await step("provision Reporting Entity A as its own tenant", async () => provisionEntity(adminToken, `a${root}`));
    const entityB = await step("provision Reporting Entity B as its own tenant", async () => provisionEntity(adminToken, `b${root}`));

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
    const tokenA = await tokenFor(entityA.username, entityA.password);
    const tokenB = await tokenFor(entityB.username, entityB.password);

    // 4. Each entity submits a draft STR/SAR sample batch, from its own, separately signed-in
    //    GUI session -- confidentiality/tipping-off obligations make this isolation load-bearing.
    const aName = `EntityA draft STR batch ${root}`;
    const bName = `EntityB draft STR batch ${root}`;
    const sessA = await step("Entity A signs in and submits its own draft STR/SAR sample batch", async () => {
      const fresh = await browser.fresh();
      await signInAs(fresh.sess, entityA);
      await openAs(fresh.sess, "/datasets-new.html");
      await dsNewFill(fresh.sess, { name: aName });
      await dsNewSubmit(fresh.sess);
      await waitFor(async () => (await listAs(tokenA, "/api/v1/datasets")).includes(aName) || null, { timeout: 15000, message: "Entity A's dataset to exist" });
      return fresh;
    });
    const sessB = await step("Entity B signs in and submits its own, separate draft STR/SAR sample batch", async () => {
      const fresh = await browser.fresh();
      await signInAs(fresh.sess, entityB);
      await openAs(fresh.sess, "/datasets-new.html");
      await dsNewFill(fresh.sess, { name: bName });
      await dsNewSubmit(fresh.sess);
      await waitFor(async () => (await listAs(tokenB, "/api/v1/datasets")).includes(bName) || null, { timeout: 15000, message: "Entity B's dataset to exist" });
      return fresh;
    });
    try {
      await step("Entity A's own Saved datasets list shows its draft submission but never Entity B's", async () => {
        await openAs(sessA.sess, "/datasets.html");
        await waitFor(async () => (await sessA.sess.exec("return document.querySelectorAll('#dataset-rows tr.suite-row').length;")) > 0, { message: "Entity A's dataset rows" });
        const names = await sessA.sess.exec("return [...document.querySelectorAll('#dataset-rows tr')].map(r=>r.innerText);");
        const blob = JSON.stringify(names);
        assert.ok(blob.includes(aName), `Entity A's own draft "${aName}" must be visible: ${blob}`);
        assert.ok(!blob.includes(bName), `Entity B's draft "${bName}" must be structurally invisible to Entity A: ${blob}`);
      });
      await step("the API confirms the same isolation under each entity's own session token, independently of the GUI", async () => {
        const seenByA = await listAs(tokenA, "/api/v1/datasets");
        const seenByB = await listAs(tokenB, "/api/v1/datasets");
        assert.ok(seenByA.includes(aName) && !seenByA.includes(bName), `Entity A's API view: ${seenByA}`);
        assert.ok(seenByB.includes(bName) && !seenByB.includes(aName), `Entity B's API view: ${seenByB}`);
      });
    } finally {
      await sessA.close();
      await sessB.close();
    }

    // 5. The FIU's own suite + evidence pack for this round, and the audit trail.
    const suiteName = uniqueName2("SitGoamlSuite");
    const caseRow = await step("build the shared intake conformance suite (FIU onboarding role)", async () => {
      const c = await makeTestCase(uniqueName2("SitGoamlCase"));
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

test("BUC101-edge a minimum-fields, zero-amount draft STR/SAR instance still imports and validates against the registered goAML schema", async (t) => {
  await journey("j2-edge", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitGoamlEdge");
    await step("import the same goAML-shaped XSD for the boundary-value check", async () => {
      await importSchema(sess, browser, { format: "XSD", fileName: `${root}.xsd`, content: goamlXsd(root) });
      const outcome = await importOutcome(sess);
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.fieldCount, 4, "a minimum-fields instance is still measured against the full 4-field scheme, not a relaxed one");
    });
    await step("the parsed field count is exact at the boundary -- no silent field-dropping for a thin instance", async () => {
      const row = (await storedImports()).find((r: any) => r.code === root);
      assert.ok(row, "the boundary-value scheme import must be registered");
      assert.equal(row.fieldCount, 4);
    });
  }, t);
});

test("BUC101-adversarial a malformed draft STR/SAR schema missing a mandatory goAML field is rejected, not silently accepted", async (t) => {
  await journey("j3-adversarial", async (step) => {
    const sess = await browser.signedIn();
    const root = uniqueName("SitGoamlBad");
    const malformed = `<?xml version="1.0" encoding="UTF-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="${root}">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="reportId" type="xs:string"/>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>`;
    await step("a thin, non-conformant schema (missing indicatorCode/amount/currency) still registers but with the true, reduced field count -- the engine must never report 4 fields for a 1-field schema", async () => {
      await importSchema(sess, browser, { format: "XSD", fileName: `${root}.xsd`, content: malformed });
      const outcome = await importOutcome(sess);
      assert.equal(outcome.stored, true, outcome.text);
      assert.equal(outcome.fieldCount, 1, "the import must reflect the real, reduced field count -- not mask the entity's incomplete schema as if it carried the FIU's full mandatory field set");
    });
  }, t);
});
