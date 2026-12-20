const { edit } = require('./edit.cjs');
edit('apps/api/src/catalog/quality-score.ts', [
[`export interface GateResult {`,
`/** The case's objective as written in its source (a plain string literal), or null when there is none. */
export function objectiveOf(text: string): string | null {
  const m = /\\bobjective\\s*:\\s*(['"\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1/.exec(text);
  return m ? m[2]!.replace(/\\\\n/g, ' ').replace(/\\\\(['"\`\\\\])/g, '$1') : null;
}

/** Longest objective the plain-language rule allows (tests/plain-language-catalog.test.ts enforces the same limit on the whole catalogue). */
export const OBJECTIVE_MAX = 520;

/** The first plain-language rule an objective breaks, or null. Same rules as tests/plain-language-catalog.test.ts. */
export function objectiveProblem(objective: string): string | null {
  const o = objective.trim();
  if (o.length < 25) return 'it is too short to explain anything';
  if (o.length > OBJECTIVE_MAX) return \`it is an essay (\${o.length} characters; keep it to \${OBJECTIVE_MAX - 20} or fewer and put the detail in the steps)\`;
  if (!/^[A-Z"“]/.test(o)) return 'it should start with a capital letter';
  if (!/[.!?…)]$/.test(o)) return 'it should end as a sentence';
  const jargon = findJargon(o);
  return jargon ? \`it contains \${jargon}\` : null;
}

export interface GateResult {`],
[`  if (!after.metrics.key || after.metrics.key !== before.metrics.key) return fail('the rewrite changed or lost the case key');`,
`  if (!after.metrics.key || after.metrics.key !== before.metrics.key) return fail('the rewrite changed or lost the case key');
  // A rewrite may not make the objective harder to read. One it leaves alone is not judged here (older cases are cleaned up separately).
  const objective = objectiveOf(afterText);
  if (objective !== null && objective !== objectiveOf(beforeText)) {
    const problem = objectiveProblem(objective);
    if (problem) return fail(\`the rewrite's objective breaks the plain-language rule: \${problem}\`);
  }`],
[`export type QualityFocus =`, `import { findJargon } from './plain-language.js';\n\nexport type QualityFocus =`],
]);
edit('apps/fixer-agent/src/agent.ts', [
[`Update them when you add a checkpoint so they say what is now checked.',`,
 `Update the step wording (description and expected) so it says what is now checked. Keep the objective to one or two plain sentences of at most 500 characters, with no status codes, routes or code names: detail belongs in the steps, not the objective.',`],
]);
edit('tests/quality-score.test.ts', [
[`import { arrayElements, gateRewrite, measureSource, scoreSource } from`, `import { arrayElements, gateRewrite, measureSource, objectiveOf, objectiveProblem, scoreSource } from`],
]);
const fs = require('fs');
let t = fs.readFileSync('tests/quality-score.test.ts', 'utf8');
const nl = t.includes('\r\n') ? '\r\n' : '\n';
t = t.replace(/\s*$/, nl) + [
"",
"const WITH_OBJECTIVE = STATUS_ONLY.replace(\"key: 'SB-DEMO-WEAK',\", \"key: 'SB-DEMO-WEAK', objective: 'Check that the health answer says the service is fine.',\");",
"const ADD_CHECK = `expected_status: 200, expect_json: [{ path: 'status', equals: 'ok' }],`;",
"",
"test('the gate reads the objective and refuses a rewrite that turns it into an essay or fills it with jargon', () => {",
"  assert.equal(objectiveOf(WITH_OBJECTIVE), 'Check that the health answer says the service is fine.');",
"  assert.equal(objectiveOf(STATUS_ONLY), null);",
"  const better = WITH_OBJECTIVE.replace('expected_status: 200,', ADD_CHECK);",
"  assert.equal(gateRewrite(WITH_OBJECTIVE, better).ok, true);",
"  const essay = better.replace('the service is fine.', 'the service is fine. ' + 'It also checks one more small thing about the answer. '.repeat(12));",
"  assert.match(gateRewrite(WITH_OBJECTIVE, essay).reason!, /plain-language rule: it is an essay/);",
"  const jargon = better.replace('the service is fine.', 'the service is fine and answers 404 for unknown paths.');",
"  assert.match(gateRewrite(WITH_OBJECTIVE, jargon).reason!, /plain-language rule: it contains a bare status code/);",
"});",
"",
"test('an objective the rewrite leaves alone is not judged, so older cases can still be improved', () => {",
"  const old = WITH_OBJECTIVE.replace('Check that the health answer says the service is fine.', 'Check the answer for 404 on unknown paths. ' + 'x '.repeat(300));",
"  assert.equal(gateRewrite(old, old.replace('expected_status: 200,', ADD_CHECK)).ok, true);",
"  assert.equal(objectiveProblem('Short.'), 'it is too short to explain anything');",
"});",
""].join(nl);
fs.writeFileSync('tests/quality-score.test.ts', t);
console.log('ok');
