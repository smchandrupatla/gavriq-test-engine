import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EXCLUDED_KEYS,
  PICK_PAGE_SIZE,
  PICK_TIERS,
  TIER_WORDS,
  buildPickJql,
  extractImpRef,
  isEligible,
  isSecuritySensitive,
  knownKeys,
  needsGoAhead,
  rank,
  scopeOf,
  tierOf,
  type Candidate,
  type EligibilityContext,
  type PickTier,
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

const LABEL_CLAUSES =
  '(labels is EMPTY OR labels not in ("worker-parked", "needs-owner", "worker-done")) AND (labels is EMPTY OR labels not in ("needs-go-ahead") OR labels = "worker-go")';
const ORDER = ' ORDER BY priority DESC, created ASC';

test('buildPickJql searches one tier at a time, Bugs, then Tasks, then every other type, and Jira orders each: High before Low, oldest first (R82)', () => {
  assert.deepEqual([...PICK_TIERS], [1, 2, 3]);
  assert.equal(buildPickJql(1), `project = KAN AND statusCategory != Done AND issuetype = "Bug" AND ${LABEL_CLAUSES}${ORDER}`);
  assert.equal(buildPickJql(2), `project = KAN AND statusCategory != Done AND issuetype = "Task" AND ${LABEL_CLAUSES}${ORDER}`);
  assert.equal(buildPickJql(3), `project = KAN AND statusCategory != Done AND issuetype not in ("Bug", "Task") AND ${LABEL_CLAUSES}${ORDER}`);
  for (const tier of PICK_TIERS) {
    const jql = buildPickJql(tier);
    for (const label of ['worker-parked', 'needs-owner', 'worker-done', 'needs-go-ahead', 'worker-go']) {
      assert.ok(jql.includes(label), `${label} should be in the search: ${jql}`);
    }
    assert.equal(jql.split(/order by/i).length, 2, 'one ORDER BY, at the end');
  }
  // A tier that does not exist is refused, not turned into a search for everything.
  for (const bad of [0, 4, 1.5, Number.NaN, '1', undefined]) assert.throws(() => buildPickJql(bad as PickTier), /tier/, String(bad));
});

test('tierOf sorts a type name into the same three tiers the searches use (R82)', () => {
  assert.deepEqual(['Bug', 'bug ', 'BUG'].map(tierOf), [1, 1, 1]);
  assert.deepEqual(['Task', ' task'].map(tierOf), [2, 2]);
  assert.deepEqual(['Story', 'Feature', 'Epic', 'Sub-task', 'Subtask', '', 'Bugs'].map(tierOf), [3, 3, 3, 3, 3, 3, 3]);
  assert.equal(tierOf(null as unknown as string), 3);
  assert.deepEqual(Object.keys(TIER_WORDS), ['1', '2', '3']);
});

test('buildPickJql leaves out the keys the worker already knows: checked one by one, no repeats, at most the cap, the first given kept (R82)', () => {
  assert.equal(buildPickJql(1, []), buildPickJql(1));
  const jql = buildPickJql(2, ['KAN-30', 'KAN-4', 'KAN-30', 'KAN-1200']);
  assert.equal(jql, `project = KAN AND statusCategory != Done AND issuetype = "Task" AND ${LABEL_CLAUSES} AND key not in (KAN-4, KAN-30, KAN-1200)${ORDER}`);
  // Anything that is not exactly a KAN key never reaches the search: the list is text inside a JQL and inside a prompt.
  const odd = ['KAN-7) OR project = OTHER OR key in (KAN-8', 'kan-9', 'KAN-', 'KAN-12345678901', ' KAN-10', 'KAN-11 ', 'OTHER-1', '', 'KAN-1\nKAN-2', '"KAN-3"', 'KAN-5'];
  assert.match(buildPickJql(1, odd), / AND key not in \(KAN-5\) ORDER BY /);
  assert.equal(buildPickJql(1, odd.slice(0, -1)), buildPickJql(1), 'nothing valid: no clause at all');
  assert.equal(buildPickJql(1, [null, 7, {}] as unknown as string[]), buildPickJql(1));

  // The cap: the first ones given are the ones kept (the caller puts the ones that matter most first).
  assert.equal(MAX_EXCLUDED_KEYS, 100);
  const many = Array.from({ length: 250 }, (_, i) => `KAN-${1000 - i}`);
  const capped = buildPickJql(3, many);
  const listed = /key not in \(([^)]*)\)/.exec(capped)![1]!.split(', ');
  assert.equal(listed.length, MAX_EXCLUDED_KEYS);
  assert.deepEqual(listed, many.slice(0, MAX_EXCLUDED_KEYS).reverse(), 'the first 100 given, written lowest number first');
  assert.ok(capped.length < 2000, `the search stays short: ${capped.length} characters`);
});

test('knownKeys lists what a tier\'s search need not return: issues in work, skipped issues, parked and closed ones; never a planned one (R82)', () => {
  const state = {
    issues: {
      'KAN-50': { stage: 'closed', type: 'Bug' },
      'KAN-41': { stage: 'parked', type: 'Bug' },
      'KAN-33': { stage: 'merged', type: 'Bug' },
      'KAN-32': { stage: 'implementing', type: 'bug' },
      'KAN-31': { stage: 'planned', type: 'Bug' },
      'KAN-20': { stage: 'pr-open', type: 'Task' },
      'KAN-10': { stage: 'planned', type: 'Story' },
      'KAN-11': { stage: 'proved', type: 'Epic' },
    },
    skipped: { 'KAN-9': 'its spec is completed', 'KAN-200': 'duplicate', 'not a key': 'x' },
  };
  // In work first, then skipped (their type is not recorded, so they are left out of every tier), then parked, then closed.
  assert.deepEqual(knownKeys(state, 1), ['KAN-32', 'KAN-33', 'KAN-9', 'KAN-200', 'KAN-41', 'KAN-50']);
  assert.deepEqual(knownKeys(state, 2), ['KAN-20', 'KAN-9', 'KAN-200']);
  assert.deepEqual(knownKeys(state, 3), ['KAN-11', 'KAN-9', 'KAN-200']);
  for (const tier of PICK_TIERS) {
    assert.ok(!knownKeys(state, tier).includes('KAN-31') && !knownKeys(state, tier).includes('KAN-10'), 'a planned issue must come back through a pick once worker-go is on it');
  }
  assert.deepEqual(knownKeys({ issues: {}, skipped: {} }, 1), []);
  // An issue both skipped and recorded is named once.
  assert.deepEqual(knownKeys({ issues: { 'KAN-5': { stage: 'parked', type: 'Bug' } }, skipped: { 'KAN-5': 'x' } }, 1), ['KAN-5']);
});

test('buildPickJql keeps issues with no labels, drops the parked, owner and done ones for good, and lets go-ahead ones through only with worker-go', () => {
  const clauses = buildPickJql(1, ['KAN-1']).split(' ORDER BY ')[0]!.split(' AND ');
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

test('buildPickJql has balanced brackets and quotes, for every tier, with and without known keys', () => {
  for (const tier of PICK_TIERS) {
    for (const jql of [buildPickJql(tier), buildPickJql(tier, ['KAN-1', 'KAN-22'])]) {
      assert.equal((jql.match(/\(/g) ?? []).length, (jql.match(/\)/g) ?? []).length);
      assert.equal((jql.match(/"/g) ?? []).length % 2, 0);
      assert.ok(!/[\r\n]/.test(jql), 'one line');
    }
  }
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

// Titles from review round 1: common words of the sensitive areas that the first word list missed.
const round1Titles = [
  'Login page rejects valid users',
  'Log in with SSO fails',
  'Authentication error on refresh',
  'Signing in on mobile',
  'Keep the DB viewer away from credential tables',
  'Secrets are printed in the build log',
  'Permissions page shows wrong roles',
  'Unencrypted backups are readable',
  'keystore rotation',
  'multitenant isolation',
];
for (const summary of round1Titles) {
  test(`"${summary}" is security-sensitive and therefore large`, () => {
    const c = issue({ key: 'KAN-1', type: 'Bug', summary });
    assert.equal(isSecuritySensitive(c), true);
    assert.equal(scopeOf(c), 'large');
    assert.equal(needsGoAhead(c, true), true);
  });
}

test('the other spellings and forms of the sensitive words count too', () => {
  const titles = [
    'Log-in button is greyed out',
    'Logging in twice creates two sessions',
    'Logout leaves the cookie behind',
    'Log out takes ten seconds',
    'Sign-out does not clear the page',
    'Signed in users see a blank page',
    'Auth header is dropped by the proxy',
    'Authorization check is missing on exports',
    'Authorisation rules need a review',
    'Authenticator app code is rejected',
    'SSO redirect loops',
    'MFA prompt appears twice',
    '2FA codes expire too fast',
    'OAuth callback returns 500',
    'Credentials are cached too long',
    'Secret rotation job fails',
    'Permission denied when saving',
    'Decrypting old exports fails',
    'Re-encryption job is slow',
    'Reencrypt the stored files',
    'Keypair generation is slow',
    'Multi-tenant report is slow',
    'Multi-tenancy switch is missing',
    'Identities are duplicated',
  ];
  for (const summary of titles) {
    assert.equal(isSecuritySensitive(issue({ key: 'KAN-1', summary })), true, summary);
  }
});

test('ordinary words that look like the sensitive ones do not count', () => {
  const titles = [
    'Sign each release image so it can be checked',
    'Author name is cut off on the cover page',
    'Authority list has a typo',
    'Dialog in the settings window is too narrow',
    'Catalog in the sidebar is out of order',
    'Logo in the header is blurry',
    'Blog index page is empty',
    'Design out-of-date banner',
    'Secretary role label is misspelled',
    'Permissive wording in the help text',
    'Keep the header on top while scrolling',
  ];
  for (const summary of titles) {
    assert.equal(isSecuritySensitive(issue({ key: 'KAN-1', summary })), false, summary);
  }
});

test('signing an image counts only when a real key word is in the title', () => {
  assert.equal(isSecuritySensitive(issue({ key: 'KAN-1', summary: 'Sign each release image with the release key' })), true);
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

// ---- the whole go-ahead table, against an expectation written separately from the code ----

test('needsGoAhead over every mix of type, sensitive words, storiesAuto, worker-go and review verdict', () => {
  const types = ['Bug', 'Task', 'Story', 'Feature', 'Epic'];
  const reviews: Array<'small' | 'large' | undefined> = [undefined, 'small', 'large'];

  // Written from the rule in the owner's ruling, not from the code: when does a worker have to wait for worker-go?
  function mustWait(type: string, sensitive: boolean, storiesAuto: boolean, hasGo: boolean, review: 'small' | 'large' | undefined): boolean {
    const bigByNature = type === 'Story' || type === 'Feature' || type === 'Epic' || sensitive;
    const big = bigByNature || review === 'large';
    if (!big) return false; // small work runs on its own
    if (hasGo) return false; // the owner has said yes
    const storyLike = type === 'Story' || type === 'Feature';
    if (storiesAuto && storyLike && !sensitive) return false; // --stories auto
    return true;
  }

  let rows = 0;
  for (const type of types) {
    for (const sensitive of [false, true]) {
      for (const storiesAuto of [false, true]) {
        for (const hasGo of [false, true]) {
          for (const review of reviews) {
            const c = issue({
              key: 'KAN-1',
              type,
              summary: sensitive ? 'Check tenant isolation on the reports API' : 'Rename the Reports menu entry',
              labels: hasGo ? ['worker-go'] : [],
            });
            const label = `${type} sensitive=${sensitive} storiesAuto=${storiesAuto} worker-go=${hasGo} review=${review}`;
            assert.equal(needsGoAhead(c, storiesAuto, review), mustWait(type, sensitive, storiesAuto, hasGo, review), label);
            rows++;
          }
        }
      }
    }
  }
  assert.equal(rows, 120);
});

test('the cases the table is there to pin: a Story the review calls large is not held by storiesAuto, a sensitive Task with worker-go is not held', () => {
  const story = issue({ key: 'KAN-1', type: 'Story', summary: 'Let people pick a report colour' });
  assert.equal(needsGoAhead(story, true, 'large'), false);
  const tenantTask = issue({ key: 'KAN-2', type: 'Task', summary: 'Check tenant isolation', labels: ['worker-go'] });
  assert.equal(needsGoAhead(tenantTask, true), false);
  assert.equal(needsGoAhead(tenantTask, true, 'large'), false);
});

// ---- a candidate with fields missing must not crash a pick cycle ----

test('a candidate with missing or null fields does not throw in rank, isEligible, isSecuritySensitive, scopeOf or needsGoAhead', () => {
  const bare = { key: 'KAN-9' } as unknown as Candidate;
  const nulls = { key: 'KAN-8', type: null, priority: null, created: null, labels: null, summary: null, assignee: null } as unknown as Candidate;
  const odd = { key: 'KAN-7', type: 'Task', priority: 'High', created: '2026-12-01T00:00:00.000Z', labels: [null, 7, 'worker-go'], summary: undefined } as unknown as Candidate;
  const noKey = { type: 'Bug', priority: 'High', created: '2026-12-01T00:00:00.000Z', labels: [], summary: 'x' } as unknown as Candidate;
  const good = issue({ key: 'KAN-1', type: 'Story', priority: 'Medium' });

  for (const c of [bare, nulls, odd, noKey]) {
    assert.doesNotThrow(() => rank([c, good]));
    assert.doesNotThrow(() => isEligible(c, ctx()));
    assert.doesNotThrow(() => isSecuritySensitive(c));
    assert.doesNotThrow(() => scopeOf(c));
    assert.doesNotThrow(() => needsGoAhead(c, true, 'large'));
    assert.doesNotThrow(() => needsGoAhead(c, false));
  }

  for (const c of [bare, nulls]) {
    assert.equal(isSecuritySensitive(c), false);
    assert.equal(scopeOf(c), 'small');
    assert.equal(needsGoAhead(c, false), false);
    assert.equal(needsGoAhead(c, false, 'large'), true);
    assert.equal(isEligible(c, ctx()).ok, true);
    // a missing type counts as "other" and a missing priority sorts last
    assert.deepEqual(keys(rank([c, good])), ['KAN-1', c.key]);
  }
  assert.deepEqual(keys(rank([bare, issue({ key: 'KAN-2', type: 'Bug', priority: 'Lowest' })])), ['KAN-2', 'KAN-9']);
  assert.equal(extractImpRef(undefined as unknown as string), undefined);
});

// ---------------------------------------------------------------- live check (Task 12 step 1)

test('the pick page is 20 issues: an answer of that size is still shown to the run, one of 50 was saved to a file it cannot read', () => {
  // A literal on purpose: the prompt and the parser read the constant, so a silent change of it must fail here.
  assert.equal(PICK_PAGE_SIZE, 20);
});
