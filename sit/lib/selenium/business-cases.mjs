// Shared helpers for the business-use-case acceptance SIT cases (sit/cases/105-109), one file
// per docs/business-cases/06..10-*.md write-up. Built on top of the same flow.mjs/flows.mjs
// primitives 72-selenium-business-e2e.sit.ts already uses -- nothing here replaces those, it
// only adds what the business-case walkthroughs need that the existing journeys do not:
// a flat custom scheme builder, a Rule Canvas boundary-payload proof, and a second,
// independent actor for maker-checker / SME-approval scenarios.
import { ENV } from "../env.ts";
import { apiJson } from "../client.ts";
import { importOutcome, importSchema } from "./flows.mjs";

export { apiJson };

/**
 * Imports a custom flat scheme (business-named fields) through the real Message Designer /
 * Import Scheme screens -- the write-up's own first step for each of 105-109 ("import the
 * layout as a custom scheme"). Returns the import outcome; see each file's own "...is durably
 * stored" test for the one confirmed defect this round found here (see below).
 *
 * Deliberately stops at import, not publish: the Guided Message Designer's publish/dataset
 * mechanics changed since 72-selenium-business-e2e.sit.ts's publishDefinition() helper was
 * written (confirmed live, 2026-11-12: there is no longer any button whose text is literally
 * "Publish" anywhere on /?page=messageDesigner -- "Save definition" only autosaves a draft, and
 * neither that nor the Generate tab's own actions register a message type a dataset can
 * generate against). Reconstructing the new definition/publish/dataset-creation API sequence
 * (POST /api/v1/definitions -> /publish -> /datasets, each with its own schemaId/field-ref
 * shape) is out of scope for this round; it is a second, separate finding from the import
 * durability one, worth its own follow-up. Every other step in 105-109 that needs a
 * dataset-generatable message type therefore uses an already-onboarded standard type
 * (pain.001.001.09 and friends, exactly as 72/73 already do), with business-realistic field
 * names carried wherever the API itself does not validate a field name against a catalogue
 * (POST .../messages' free-form JSON content, and Rule Canvas's own compile/simulate, which
 * never ties a condition to any message type at all).
 */
export async function importCustomScheme(sess, browser, { root, fields }) {
  const xsd = flatXsd(root, fields);
  await importSchema(sess, browser, { format: "XSD", fileName: `${root}.xsd`, content: xsd });
  return importOutcome(sess);
}

/** A minimal flat XSD: one root element, a sequence of simple named fields. required:false
 *  adds minOccurs="0" (the field count/mandatory count convention importOutcome() checks
 *  against is exactly: fieldCount = leaf elements, mandatoryCount = those without minOccurs=0,
 *  the same convention sit/lib/selenium/converter-fixtures.mjs's ORDER_XSD already relies on). */
export function flatXsd(root, fields) {
  const children = fields
    .map((f) => `        <xs:element name="${f.name}" type="${f.type || "xs:string"}"${f.required === false ? ' minOccurs="0"' : ""}/>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">\n  <xs:element name="${root}">\n    <xs:complexType>\n      <xs:sequence>\n${children}\n      </xs:sequence>\n    </xs:complexType>\n  </xs:element>\n</xs:schema>\n`;
}

/** Signs a second, independent account in directly -- not the cached SIT-operator token
 *  apiJson() always carries. Needed wherever the product compares against the *authenticated
 *  caller's own* user id, not a body field: ruleLifecycle.ts's maker-checker ("author cannot
 *  publish their own rule") and an AI-authoring draft's named-SME approval both work this way. */
export async function loginAs(username, password) {
  const res = await fetch(`${ENV.apiBase}/api/v1/session/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenantSlug: ENV.tenantSlug, username, password }),
    signal: AbortSignal.timeout(8000),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, token: body.token, body };
}

/** A bearer-scoped fetch for a specific actor's own token, parallel to client.ts's apiJson()
 *  (which always uses the cached SIT-operator session). */
export async function apiAs(token, path, init = {}) {
  const res = await fetch(`${ENV.apiBase}${path}`, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init.headers || {}) },
    signal: AbortSignal.timeout(8000),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

/**
 * A throwaway second tenant user for a maker-checker or SME-approval scenario. Confirmed
 * against apps/api/src/kernel/policy.ts's evaluateAccess(): with roles removed, any ACTIVE
 * account already carries every non-admin permission (rules:create, rules:approve,
 * catalogue:read/write, runs:execute, artefacts:write) -- only the five admin: and users: platform
 * permissions need seesAllData (the built-in admin, or a system Admin-role holder). So this
 * plain disposable account is already a valid "checker"/"SME": no role assignment is needed,
 * only a user id distinct from whoever authored the thing being approved.
 */
export async function secondActor(adminToken, tag) {
  const tenants = await apiAs(adminToken, "/api/v1/admin/tenants");
  if (tenants.status !== 200) throw new Error(`setup: admin must list tenants (${tenants.status})`);
  const tenantId = tenants.body.data[0].id;
  const username = `sitbuc.${tag}`;
  const password = `Buc-${tag}-Pw1!`;
  const created = await apiAs(adminToken, `/api/v1/admin/tenants/${tenantId}/users`, {
    method: "POST",
    body: JSON.stringify({
      username,
      displayName: `Business-case second actor ${tag}`,
      email: `${username}@example.invalid`,
      password,
      securityQuestion: "Business-case second-actor marker?",
      securityAnswer: tag,
    }),
  });
  if (created.status !== 201) throw new Error(`setup: second actor must be created (${created.status} ${JSON.stringify(created.body)})`);
  const signedIn = await loginAs(username, password);
  if (signedIn.status !== 200) throw new Error(`setup: second actor must sign in (${signedIn.status})`);
  // KAN-2442: the admin-issued password is temporary; until it is changed the token reaches only session/me,
  // change-password and logout, so finish the forced change before the actor approves anything.
  const accepted = await apiAs(signedIn.token, "/api/v1/session/change-password", { method: "POST", body: JSON.stringify({ newPassword: `${password}-Chosen#7` }) });
  if (accepted.status !== 200) throw new Error(`setup: second actor must change the temporary password (${accepted.status} ${JSON.stringify(accepted.body)})`);
  return {
    tenantId,
    userId: created.body.id,
    username,
    token: signedIn.token,
    async cleanup() {
      try {
        const fresh = await apiAs(adminToken, `/api/v1/admin/tenants/${tenantId}/users`);
        const row = (fresh.body.data || []).find((u) => u.username === username);
        if (row) await apiAs(adminToken, `/api/v1/admin/tenants/${tenantId}/users/${row.id}`, { method: "DELETE", headers: { "if-match": row.etag } });
      } catch { /* best-effort cleanup only */ }
    },
  };
}

/**
 * Rule Canvas's own backend (apps/api/src/modules/ruleCanvas.ts, served at
 * POST /api/v1/rules/canvas/simulate -- the same route the companion canvas page at
 * /rule-canvas/ calls), used the way compileCanvas()'s own fallback path is built to be used:
 * bare condition leaves with no nodes/edges graph join with an implicit AND, or OR if a lone
 * {kind:"any"} node is present. Proves a condition fires (or does not) against one exact,
 * hand-built boundary payload -- deterministic, no dependency on what a generated dataset
 * happens to contain.
 */
export async function canvasSimulate(name, nodes, payload) {
  const res = await apiJson("/api/v1/rules/canvas/simulate", {
    method: "POST",
    body: JSON.stringify({ name, nodes, payload }),
  });
  if (res.status !== 200) throw new Error(`canvas simulate failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

/**
 * Stages a rule (as its author, the cached SIT-operator session) unless it is already staged,
 * then promotes/activates it as a distinct second actor with a reason comment -- the
 * maker-checker gate (ruleLifecycle.ts's assertLifecycle) refuses "activate" when the
 * promoting actorUserId equals the rule's own created_by, and refuses "activate" with no
 * reason at all. A rule that is already staged is not staged again: the API answers 422
 * "cannot move staged to staged", so a caller that staged it in an earlier step (the
 * maker-checker negative cases do) goes straight to the second actor's activation.
 * Response shapes: GET /api/v1/rules/:id wraps the rule as {data}, but
 * POST /api/v1/rules/:id/transitions returns the rule row itself (transitionDetectionRule),
 * so the staged etag is body.etag, not body.data.etag.
 */
export async function stageAndPromote(ruleId, checkerToken, reason) {
  const before = await apiJson(`/api/v1/rules/${ruleId}`);
  if (before.status !== 200) throw new Error(`setup: rule ${ruleId} must exist to stage`);
  let etag = before.body.data.etag;
  if (before.body.data.status !== "staged") {
    const staged = await apiJson(`/api/v1/rules/${ruleId}/transitions`, {
      method: "POST",
      headers: { "if-match": etag },
      body: JSON.stringify({ transition: "stage", environment: "lab" }),
    });
    if (staged.status !== 200) throw new Error(`stage failed: ${staged.status} ${JSON.stringify(staged.body)}`);
    etag = staged.body.etag;
  }
  return apiAs(checkerToken, `/api/v1/rules/${ruleId}/transitions`, {
    method: "POST",
    headers: { "if-match": etag },
    body: JSON.stringify({ transition: "activate", environment: "lab", reason }),
  });
}

/** Runs named steps so a failure says which step of the journey broke, with a screenshot --
 *  the same helper 72-selenium-business-e2e.sit.ts defines locally, shared here since every
 *  one of 105-109 needs it. */
/** Re-throws `error` with `[step: label] ` prefixed onto its message, without mutating the
 *  original: newer Node (confirmed on v26 here) makes AssertionError.prototype.message a
 *  getter with no setter, so a direct `error.message = ...` (the pattern
 *  72-selenium-business-e2e.sit.ts's own journey() helper uses) silently throws inside the
 *  catch block instead, discarding the real assertion text and reporting an empty message. */
function prefixedError(label, error) {
  const already = /^\[step:/.test(error.message || "");
  const wrapped = new Error(already ? error.message : `[step: ${label}] ${error.message}`);
  wrapped.stack = error.stack;
  wrapped.cause = error;
  return wrapped;
}

export function journeyRunner(browser, saveShot) {
  return async function journey(name, body, t) {
    if (!(await browser.available(`buc-${name}`))) { t.skip(browser.reason); return; }
    const sess = await browser.signedIn();
    let current = "start";
    const step = async (label, fn) => {
      current = label;
      try { return await fn(); }
      catch (error) {
        await saveShot(sess, `buc-${name}-${label.replace(/\W+/g, "-")}`);
        throw prefixedError(label, error);
      }
    };
    try { await body(step, sess); }
    catch (error) { throw prefixedError(current, error); }
  };
}
