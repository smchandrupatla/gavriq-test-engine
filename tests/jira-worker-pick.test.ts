import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPickJql,
  extractImpRef,
  isEligible,
  isSecuritySensitive,
  needsGoAhead,
  rank,
  scopeOf,
  type Candidate,
  type EligibilityContext,
} from '../apps/jira-worker/src/pick.js';

function issue(over: Partial<Candidate> & { key: string }): Candidate {
  return {
    type: 'Bug',
    priority: 'Medium',
    created: '2026-12-01T10:00:00.000Z',
    labels: [],
    summary: 'Export button is greyed out on the report page',
    ...over,
  };
}

function ctx(over: Partial<EligibilityContext> = {}): EligibilityContext {
  return { impStatus: () => 'unknown', skipped: {}, me: 'owner-1', ...over };
}

const keys = (list: Candidate[]) => list.map((c) => c.key);

// ---- ordering ----

test('a High Task ranks after a Low Bug', () => {
  const highTask = issue({ key: 'KAN-1', type: 'Task', priority: 'High' });
  const lowBug = issue({ key: 'KAN-2', type: 'Bug', priority: 'Low' });
  assert.deepEqual(keys(rank([highTask, lowBug])), ['KAN-2', 'KAN-1']);
});

test('inside a type, High before Low, then oldest first', () => {
  const list = [
    issue({ key: 'KAN-1', priority: 'Low', created: '2026-11-01T00:00:00.000Z' }),
    issue({ key: 'KAN-2', priority: 'High', created: '2026-12-10T00:00:00.000Z' }),
    issue({ key: 'KAN-3', priority: 'High', created: '2026-12-02T00:00:00.000Z' }),
    issue({ key: 'KAN-4', priority: 'Highest', created: '2026-12-20T00:00:00.000Z' }),
    issue({ key: 'KAN-5', priority: 'Medium', created: '2026-12-05T00:00:00.000Z' }),
    issue({ key: 'KAN-6', priority: 'Lowest', created: '2026-10-01T00:00:00.000Z' }),
  ];
  assert.deepEqual(keys(rank(list)), ['KAN-4', 'KAN-3', 'KAN-2', 'KAN-5', 'KAN-1', 'KAN-6']);
});

test('types run Bug, Task, then Story, Feature, Epic and any other type together by priority', () => {
  const list = [
    issue({ key: 'KAN-1', type: 'Epic', priority: 'Highest' }),
    issue({ key: 'KAN-2', type: 'Story', priority: 'Low' }),
    issue({ key: 'KAN-3', type: 'Task', priority: 'Low' }),
    issue({ key: 'KAN-4', type: 'Bug', priority: 'Lowest' }),
    issue({ key: 'KAN-5', type: 'Feature', priority: 'High' }),
    issue({ key: 'KAN-6', type: 'Sub-task', priority: 'Medium' }),
  ];
  assert.deepEqual(keys(rank(list)), ['KAN-4', 'KAN-3', 'KAN-1', 'KAN-5', 'KAN-6', 'KAN-2']);
});

test('type and priority names match whatever their capital letters', () => {
  const list = [
    issue({ key: 'KAN-1', type: 'task', priority: 'HIGH' }),
    issue({ key: 'KAN-2', type: 'BUG', priority: 'low' }),
  ];
  assert.deepEqual(keys(rank(list)), ['KAN-2', 'KAN-1']);
});

test('an unknown priority sorts after Lowest', () => {
  const list = [
    issue({ key: 'KAN-1', priority: 'Whenever' }),
    issue({ key: 'KAN-2', priority: 'Lowest' }),
    issue({ key: 'KAN-3', priority: '' }),
  ];
  assert.deepEqual(keys(rank(list)), ['KAN-2', 'KAN-1', 'KAN-3']);
});

test('rank returns a new list and leaves the one it was given as it was', () => {
  const list = [
    issue({ key: 'KAN-1', type: 'Task' }),
    issue({ key: 'KAN-2', type: 'Bug' }),
  ];
  const before = keys(list);
  const out = rank(list);
  assert.notEqual(out, list);
  assert.deepEqual(keys(list), before);
  assert.deepEqual(keys(out), ['KAN-2', 'KAN-1']);
});

test('issues that tie on type, priority and date keep the order they came in', () => {
  const same = { type: 'Bug', priority: 'High', created: '2026-12-01T10:00:00.000Z' };
  const list = ['KAN-9', 'KAN-3', 'KAN-7', 'KAN-1'].map((key) => issue({ key, ...same }));
  assert.deepEqual(keys(rank(list)), ['KAN-9', 'KAN-3', 'KAN-7', 'KAN-1']);
});

test('creation times in Jira format with different time zones are compared as moments, not as text', () => {
  // 09:00 at +05:30 is 03:30 UTC, which is earlier than 05:00 UTC although the text sorts later.
  const list = [
    issue({ key: 'KAN-1', created: '2026-12-01T05:00:00.000+0000' }),
    issue({ key: 'KAN-2', created: '2026-12-01T09:00:00.000+0530' }),
  ];
  assert.deepEqual(keys(rank(list)), ['KAN-2', 'KAN-1']);
});

test('an unreadable creation time sorts after readable ones and does not break the order', () => {
  const list = [
    issue({ key: 'KAN-1', created: 'not a date' }),
    issue({ key: 'KAN-2', created: '2026-12-05T00:00:00.000Z' }),
    issue({ key: 'KAN-3', created: '2026-12-01T00:00:00.000Z' }),
  ];
  assert.deepEqual(keys(rank(list)), ['KAN-3', 'KAN-2', 'KAN-1']);
});

// ---- the search sent to Jira ----

test('buildPickJql names the excluded labels', () => {
  const jql = buildPickJql();
  assert.match(jql, /^project = KAN AND statusCategory != Done/);
  for (const label of ['worker-parked', 'needs-owner', 'worker-done', 'needs-go-ahead', 'worker-go']) {
    assert.ok(jql.includes(label), `${label} should be in the search: ${jql}`);
  }
  assert.ok(!/order by/i.test(jql), 'ordering is done in code, not in the search');
});

test('buildPickJql keeps issues with no labels, drops the parked, owner and done ones for good, and lets go-ahead ones through only with worker-go', () => {
  const clauses = buildPickJql().split(' AND ');
  const hardExcluded = clauses.find((c) => c.includes('worker-parked'));
  assert.ok(hardExcluded, 'a clause for the permanently excluded labels');
  assert.ok(hardExcluded.includes('needs-owner') && hardExcluded.includes('worker-done'));
  assert.ok(hardExcluded.includes('labels is EMPTY'), 'issues with no labels are kept');
  assert.ok(!hardExcluded.includes('worker-go'), 'worker-go must not rescue a parked issue');
  assert.ok(!hardExcluded.includes('needs-go-ahead'));

  const goAhead = clauses.find((c) => c.includes('needs-go-ahead'));
  assert.ok(goAhead, 'a clause for needs-go-ahead');
  assert.ok(goAhead.includes('worker-go'), 'needs-go-ahead is lifted by worker-go');
  assert.ok(goAhead.includes('labels is EMPTY'), 'issues with no labels are kept');
});

test('buildPickJql has balanced brackets and quotes', () => {
  const jql = buildPickJql();
  assert.equal((jql.match(/\(/g) ?? []).length, (jql.match(/\)/g) ?? []).length);
  assert.equal((jql.match(/"/g) ?? []).length % 2, 0);
});

// ---- the spec reference in a title ----

test('extractImpRef reads the IMP reference at the front of a title', () => {
  assert.equal(extractImpRef('[IMP-042] Fix X'), 'IMP-042');
  assert.equal(extractImpRef('[IMP-TED012] Tidy the export'), 'IMP-TED012');
  assert.equal(extractImpRef('[IMP-QW805] Quick win'), 'IMP-QW805');
});

test('extractImpRef ignores other bracketed prefixes and titles without brackets', () => {
  assert.equal(extractImpRef('[From gavriq-sfs-enterprise] Re-encrypt the stored files'), undefined);
  assert.equal(extractImpRef('Fix the export button'), undefined);
  assert.equal(extractImpRef(''), undefined);
});

test('extractImpRef only looks at the front of the title and needs something after IMP-', () => {
  assert.equal(extractImpRef('Fix X [IMP-042]'), undefined);
  assert.equal(extractImpRef('[IMP-] nothing here'), undefined);
  assert.equal(extractImpRef('[IMP-042 never closed'), undefined);
  assert.equal(extractImpRef('  [IMP-042] leading space'), 'IMP-042');
});

// ---- who may be picked ----

test('a plain issue is eligible', () => {
  assert.deepEqual(isEligible(issue({ key: 'KAN-1' }), ctx()), { ok: true });
});

test('needs-go-ahead is skipped unless worker-go is also there', () => {
  const waiting = issue({ key: 'KAN-1', labels: ['needs-go-ahead'] });
  const cleared = issue({ key: 'KAN-2', labels: ['needs-go-ahead', 'worker-go'] });
  const waitingResult = isEligible(waiting, ctx());
  assert.equal(waitingResult.ok, false);
  assert.ok(waitingResult.reason);
  assert.deepEqual(isEligible(cleared, ctx()), { ok: true });
});

test('parked, owner and done issues are never eligible, even with worker-go', () => {
  for (const label of ['worker-parked', 'needs-owner', 'worker-done']) {
    const plain = isEligible(issue({ key: 'KAN-1', labels: [label] }), ctx());
    assert.equal(plain.ok, false, label);
    assert.ok(plain.reason?.includes(label), `reason names ${label}: ${plain.reason}`);
    const withGo = isEligible(issue({ key: 'KAN-1', labels: [label, 'worker-go'] }), ctx());
    assert.equal(withGo.ok, false, `${label} with worker-go`);
  }
});

test('label names are read whatever their capital letters', () => {
  assert.equal(isEligible(issue({ key: 'KAN-1', labels: ['Worker-Parked'] }), ctx()).ok, false);
  assert.equal(isEligible(issue({ key: 'KAN-2', labels: ['Needs-Go-Ahead', 'Worker-Go'] }), ctx()).ok, true);
});

test('an issue whose IMP spec is in progress is not eligible', () => {
  const c = issue({ key: 'KAN-1', summary: '[IMP-042] Fix X' });
  const asked: string[] = [];
  const result = isEligible(c, ctx({ impStatus: (ref) => { asked.push(ref); return 'in-progress'; } }));
  assert.deepEqual(result, { ok: false, reason: 'spec in progress' });
  assert.deepEqual(asked, ['IMP-042']);
});

test('an issue whose IMP spec is completed is not eligible', () => {
  const c = issue({ key: 'KAN-1', summary: '[IMP-042] Fix X' });
  assert.deepEqual(isEligible(c, ctx({ impStatus: () => 'completed' })), { ok: false, reason: 'spec completed' });
});

test('an IMP spec that is new or not known to the engine does not stop the issue', () => {
  const c = issue({ key: 'KAN-1', summary: '[IMP-042] Fix X' });
  assert.equal(isEligible(c, ctx({ impStatus: () => 'new' })).ok, true);
  assert.equal(isEligible(c, ctx({ impStatus: () => 'unknown' })).ok, true);
});

test('the spec lookup is not made for an issue with no IMP reference', () => {
  const c = issue({ key: 'KAN-1', summary: '[From gavriq-sfs-enterprise] Re-encrypt the files' });
  const result = isEligible(c, ctx({ impStatus: () => { throw new Error('should not be asked'); } }));
  assert.equal(result.ok, true);
});

test('an issue held by another person is not eligible', () => {
  const result = isEligible(issue({ key: 'KAN-1', assignee: 'someone-else' }), ctx({ me: 'owner-1' }));
  assert.deepEqual(result, { ok: false, reason: 'held by another person' });
});

test('an unassigned issue or one assigned to the owner is eligible', () => {
  assert.equal(isEligible(issue({ key: 'KAN-1' }), ctx()).ok, true);
  assert.equal(isEligible(issue({ key: 'KAN-2', assignee: null }), ctx()).ok, true);
  assert.equal(isEligible(issue({ key: 'KAN-3', assignee: 'owner-1' }), ctx({ me: 'owner-1' })).ok, true);
});

test('when the owner is not known, any assigned issue counts as held by another person', () => {
  const result = isEligible(issue({ key: 'KAN-1', assignee: 'owner-1' }), ctx({ me: undefined }));
  assert.deepEqual(result, { ok: false, reason: 'held by another person' });
  assert.equal(isEligible(issue({ key: 'KAN-2' }), ctx({ me: undefined })).ok, true);
});

test('an issue the worker has set aside is not eligible and says why', () => {
  const result = isEligible(issue({ key: 'KAN-1' }), ctx({ skipped: { 'KAN-1': 'cannot reproduce twice' } }));
  assert.deepEqual(result, { ok: false, reason: 'skipped: cannot reproduce twice' });
  assert.equal(isEligible(issue({ key: 'KAN-2' }), ctx({ skipped: { 'KAN-1': 'cannot reproduce twice' } })).ok, true);
});

// ---- how big an issue is ----

test('a Story is large; a plain Bug is small; a Task about tenant isolation is large', () => {
  assert.equal(scopeOf(issue({ key: 'KAN-1', type: 'Story' })), 'large');
  assert.equal(scopeOf(issue({ key: 'KAN-2', type: 'Bug' })), 'small');
  assert.equal(scopeOf(issue({ key: 'KAN-3', type: 'Task', summary: 'Check tenant isolation on the reports API' })), 'large');
});

test('Features and Epics are large and a plain Task is small, whatever the capital letters', () => {
  assert.equal(scopeOf(issue({ key: 'KAN-1', type: 'Feature' })), 'large');
  assert.equal(scopeOf(issue({ key: 'KAN-2', type: 'EPIC' })), 'large');
  assert.equal(scopeOf(issue({ key: 'KAN-3', type: 'story' })), 'large');
  assert.equal(scopeOf(issue({ key: 'KAN-4', type: 'Task', summary: 'Rename the Reports menu entry' })), 'small');
});

test('each security-sensitive word in the title makes an issue large', () => {
  const titles = [
    'Sign-in page shows the wrong error',
    'Signin button does nothing on mobile',
    'Sign in fails on the second try',
    'Identity provider mapping is wrong',
    'Password rules are too loose',
    'Re-encrypt the stored files',
    'Encryption setting is not saved',
    'Rotate the API key',
    'Keys are listed in the log',
    'Tenant switcher shows other tenants',
    'Audit log misses deletions',
    'Upload fails for large files',
    'Access denied page has a typo',
    'Session expires too early',
    'Token refresh loops forever',
  ];
  for (const summary of titles) {
    assert.equal(scopeOf(issue({ key: 'KAN-1', type: 'Bug', summary })), 'large', summary);
  }
});

test('security-sensitive words are found in labels and in any capital letters', () => {
  assert.equal(scopeOf(issue({ key: 'KAN-1', summary: 'Tidy the page', labels: ['Tenant-Isolation'] })), 'large');
  assert.equal(scopeOf(issue({ key: 'KAN-2', summary: 'FIX THE PASSWORD RESET', labels: [] })), 'large');
  assert.equal(scopeOf(issue({ key: 'KAN-3', summary: 'Tidy the page', labels: ['api_key'] })), 'large');
});

test('hyphenated and bracketed uses of the words count', () => {
  assert.equal(isSecuritySensitive(issue({ key: 'KAN-1', summary: 'tenant-level report is slow' })), true);
  assert.equal(isSecuritySensitive(issue({ key: 'KAN-2', summary: 'Fix the (session) banner' })), true);
  assert.equal(isSecuritySensitive(issue({ key: 'KAN-3', summary: 'Show the key: value pairs' })), true);
});

test('words that only contain a sensitive word do not count: monkey is not key', () => {
  for (const summary of ['Rename the monkey icon', 'Keyboard shortcut for search', 'Turkey flag is missing', 'Accessibility labels on the chart']) {
    assert.equal(scopeOf(issue({ key: 'KAN-1', type: 'Bug', summary })), 'small', summary);
  }
});

test('the worker\'s own labels do not make an issue sensitive', () => {
  const labels = ['worker-reviewed', 'jira-worker', 'needs-owner', 'needs-go-ahead', 'worker-go', 'worker-parked', 'worker-done'];
  assert.equal(isSecuritySensitive(issue({ key: 'KAN-1', labels })), false);
});

// ---- who must wait for the owner ----

test('a small issue never waits for a go-ahead', () => {
  assert.equal(needsGoAhead(issue({ key: 'KAN-1', type: 'Bug' }), false), false);
  assert.equal(needsGoAhead(issue({ key: 'KAN-2', type: 'Task' }), true), false);
  assert.equal(needsGoAhead(issue({ key: 'KAN-3', type: 'Task' }), false, 'small'), false);
});

test('a large issue waits for a go-ahead until it has worker-go', () => {
  const story = issue({ key: 'KAN-1', type: 'Story' });
  assert.equal(needsGoAhead(story, false), true);
  assert.equal(needsGoAhead({ ...story, labels: ['worker-go'] }, false), false);
  const tenantTask = issue({ key: 'KAN-2', type: 'Task', summary: 'Tenant isolation check' });
  assert.equal(needsGoAhead(tenantTask, false), true);
  assert.equal(needsGoAhead({ ...tenantTask, labels: ['worker-go'] }, false), false);
});

test('with storiesAuto a Story needs no go-ahead but a tenant-isolation Task still does', () => {
  assert.equal(needsGoAhead(issue({ key: 'KAN-1', type: 'Story' }), true), false);
  assert.equal(needsGoAhead(issue({ key: 'KAN-2', type: 'Feature' }), true), false);
  const tenantTask = issue({ key: 'KAN-3', type: 'Task', summary: 'Tenant isolation check' });
  assert.equal(needsGoAhead(tenantTask, true), true);
});

test('storiesAuto never lifts the wait for Epics or for security-sensitive Stories and Features', () => {
  assert.equal(needsGoAhead(issue({ key: 'KAN-1', type: 'Epic' }), true), true);
  assert.equal(needsGoAhead(issue({ key: 'KAN-2', type: 'Story', summary: 'Let people reset their password' }), true), true);
  assert.equal(needsGoAhead(issue({ key: 'KAN-3', type: 'Feature', labels: ['audit'] }), true), true);
});

test('a Bug or Task the review found large still waits even with storiesAuto', () => {
  assert.equal(needsGoAhead(issue({ key: 'KAN-1', type: 'Bug' }), true, 'large'), true);
  assert.equal(needsGoAhead(issue({ key: 'KAN-2', type: 'Task' }), true, 'large'), true);
  assert.equal(needsGoAhead(issue({ key: 'KAN-3', type: 'Task' }), false, 'large'), true);
});

test('worker-go clears a large issue, whether it is large by its type, its words or the review', () => {
  assert.equal(needsGoAhead(issue({ key: 'KAN-1', type: 'Bug', labels: ['worker-go'] }), false, 'large'), false);
  assert.equal(needsGoAhead(issue({ key: 'KAN-2', type: 'Epic', labels: ['worker-go'] }), false), false);
  assert.equal(needsGoAhead(issue({ key: 'KAN-3', type: 'Bug', summary: 'Upload loses files', labels: ['worker-go'] }), false), false);
});

test('a small review verdict does not shrink an issue that is large on its own', () => {
  assert.equal(needsGoAhead(issue({ key: 'KAN-1', type: 'Story' }), false, 'small'), true);
  assert.equal(needsGoAhead(issue({ key: 'KAN-2', type: 'Bug', summary: 'Token refresh loops' }), true, 'small'), true);
});
