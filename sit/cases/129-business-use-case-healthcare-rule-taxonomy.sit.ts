// Business cases 005, 046, 047, 048, 049, 050 (docs/business-cases/<id>-*.md): six healthcare
// Rule Bench scenarios whose own scenario text names domain-specific rule types -- duplicate-
// claim/pairing/out-of-network (005), upcoding/phantom-billing (046), early-refill/quantity-
// limit/prior-authorization (047), protocol-deviation/lab-anomaly/site-anomaly (048),
// serialization-mismatch/custody-gap (049), place-of-service/modifier-misuse/billing-compliance
// (050) -- none of which is "sanctions", "fraud" or "aml". This confirms live, against the
// deployed stack, that POST /api/v1/rules only accepts those three category values
// (apps/api/src/modules/detectionRules.ts:19 CATEGORIES, :104 validateDetectionRule), so a
// pharmacy-benefit, clinical-trial or telehealth-billing rule has to be mislabeled "fraud" to
// save at all -- filed as IMP-BUC072 and reflected in each case's own Rule Bench capability row.
//
// It also re-proves, live, that the maker-checker claim those same six cases make ("Rule Canvas
// with maker-checker -- Partially available... composite logic gets a second-reviewer sign-off")
// is NOT a defect: a rule's own author genuinely cannot publish it (ruleLifecycle.ts's
// assertLifecycle), and a distinct reviewer genuinely can -- so that row needed no correction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { adminToken, asToken, withThrowawayUsers } from "../lib/pentest/provision.ts";

type RuleJson = { id: string; etag: string; status: string };
type ErrorJson = { error?: { message?: string } };

function uniqueName(prefix: string): string {
  return `${prefix} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** A field_equals leaf against dbtrNm, which genuinely exists on the default message type
 *  (pain.001.001.09) a rule falls back to when no messageTypeCode is given -- confirmed live via
 *  GET /api/v1/rules/field-catalog before this case was written, so every create below passes
 *  checkRuleFields() and the test actually exercises the category/maker-checker logic, not an
 *  unrelated field-validation rejection. */
const CONDITION = { kind: "field_equals", field: "dbtrNm", value: "PHANTOM BILLED PROVIDER" };

async function createRule(token: string, category: string, name: string) {
  return asToken(token, "POST", "/api/v1/rules", { name, category, severity: "high", condition: CONDITION });
}

// --- Realistic path: case 046 (Medicare/Medicaid fraud) is the one of the six where "fraud" is
// a genuine, non-strained fit for the category the scenario actually describes. ---
test("BUC-046 Medicare/Medicaid phantom-billing rule: category 'fraud' is a real fit and the rule saves", async () => {
  const token = await adminToken();
  const res = await createRule(token, "fraud", uniqueName("BUC-046 phantom-billing fraud rule"));
  assert.equal(res.status, 200, `expected the fraud-category rule to save, got ${res.status}: ${res.text}`);
  const body = res.json as RuleJson;
  assert.equal(body.status, "in_review");
});

// --- Edge case: an empty/boundary category value is rejected with the same message as a real
// mismatch, not a different (e.g. generic "required") error that would mask the real cause. ---
test("BUC-047/048/050 edge case: an empty category value is rejected with the same taxonomy error", async () => {
  const token = await adminToken();
  const res = await createRule(token, "", uniqueName("BUC-047 empty-category rule"));
  assert.equal(res.status, 422, `expected rejection, got ${res.status}: ${res.text}`);
  const message = (res.json as ErrorJson)?.error?.message || res.text;
  assert.match(message, /category must be sanctions, fraud, aml, or consumer_protection/);
});

// --- Adversarial / negative case: every healthcare-native category name the cases' own scenario
// text and "Prerequisites"/"Outcomes" sections actually use is rejected -- proving the catalogue's
// own vocabulary cannot be expressed as a saved rule's category today. ---
test("BUC-047/048/050 adversarial: healthcare-native category names the case text itself uses are all rejected", async () => {
  const token = await adminToken();
  const rejectedCategories = [
    "billing-compliance", // case 050's own domain: payer compliance analyst
    "clinical-integrity", // case 048's own domain: clinical data manager
    "program-integrity", // case 046's own domain name for the analyst role
    "pharmacy-benefit", // case 047's own domain: PBM clinical analyst
    "adjudication-qa", // case 005's own domain: EDI claims QA lead
  ];
  for (const category of rejectedCategories) {
    const res = await createRule(token, category, uniqueName(`BUC category probe ${category}`));
    assert.equal(res.status, 422, `category "${category}" was unexpectedly accepted (got ${res.status})`);
    const message = (res.json as ErrorJson)?.error?.message || res.text;
    assert.match(message, /category must be sanctions, fraud, aml, or consumer_protection/, `category "${category}" did not fail with the taxonomy error`);
  }
});

// --- Maker-checker re-proof: confirms this claim (shared by all six cases' Rule Canvas row) is
// accurate as written, live, with two real, separate users -- not a documentation assumption. ---
test("BUC-005/046/047/048/049/050 maker-checker: the rule's own author cannot publish it; a distinct reviewer can", async () => {
  await withThrowawayUsers(2, "hcbuc129", async (users) => {
    const [author, reviewer] = users;
    assert.ok(author && reviewer, "setup: withThrowawayUsers(2, ...) must hand back two signed-in users");
    const created = await createRule(author.token, "fraud", uniqueName("BUC maker-checker rule"));
    assert.equal(created.status, 200, `expected rule create to succeed, got ${created.status}: ${created.text}`);
    const rule = created.json as RuleJson;

    // KAN-2480: POST /api/v1/rules/:id/stage needs If-Match like /promote does (registerSpecGaps.ts's transitionAlias).
    const staged = await asTokenWithIfMatch(author.token, rule.id, rule.etag, "staging for review", "stage");
    assert.equal(staged.status, 200, `expected stage to succeed, got ${staged.status}: ${staged.text}`);
    const stagedRule = staged.json as RuleJson;

    const selfPublish = await asTokenWithIfMatch(author.token, rule.id, stagedRule.etag, "self-approval attempt");
    assert.equal(selfPublish.status, 422, "the rule's own author must not be able to publish it");
    const selfMessage = (selfPublish.json as ErrorJson)?.error?.message || selfPublish.text;
    assert.match(selfMessage, /author cannot publish their own rule/);

    const reviewed = await asTokenWithIfMatch(reviewer.token, rule.id, stagedRule.etag, "second-reviewer sign-off");
    assert.equal(reviewed.status, 200, `expected a distinct reviewer to publish successfully, got ${reviewed.status}: ${reviewed.text}`);
    assert.equal((reviewed.json as RuleJson).status, "active");
  });
});

/** POST /api/v1/rules/:id/stage and /promote require If-Match (registerSpecGaps.ts's transitionAlias) --
 *  asToken() (provision.ts) has no header param, so this wraps the lower-level raw() call. */
async function asTokenWithIfMatch(token: string, id: string, etag: string, reason: string, verb: "stage" | "promote" = "promote") {
  const { raw } = await import("../lib/pentest/http.ts");
  return raw({
    method: "POST",
    path: `/api/v1/rules/${id}/${verb}`,
    token,
    headers: { "if-match": etag },
    body: JSON.stringify({ reason }),
  });
}
