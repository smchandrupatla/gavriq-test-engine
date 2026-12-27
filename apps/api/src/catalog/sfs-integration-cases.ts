/**
 * Sand Bench and SFS together (S-H3 GSFSE-1791, S-D10 GSFSE-1904).
 *
 * The sending cases run only on environment sfs-int-sandbox: a throwaway SFS and Sand Bench pair started for the run,
 * wired like the integration stack of infra/integration/sandbench in the SFS repository (REST, Kafka, IBM MQ, FTP) and
 * removed afterwards, so nothing is ever sent to the standing SFS (8080) or the shared sbe-sfs-preprod. Provisioning
 * the pair (provision.mjs of that directory) leaves the objects these cases use: the connections sfs_api, sfs_kafka,
 * sfs_mq and sfs_ftp and the message type sfs.payment.v1. They address it only through int_sfs_api and int_sbe_api,
 * which no other environment defines, they are tagged sandbox-only, and the engine refuses them on any environment
 * that prohibits writes (run-guards.ts writesData).
 *
 *   SFS-INT-<CHANNEL>-001  Sand Bench sends one payment to a listed party (OFAC-1001, Ostrova Maritime Holding Co)
 *                          over the channel; SFS holds it, decides BLOCK, raises an alert and keeps its evidence.
 *   SFS-INT-API-002        the same over REST to a party on no list: SFS clears it and raises nothing.
 *   SFS-INT-READ-NNN       read-only checks on any SFS stack: SFS reports its connectors, and what it decided for
 *                          payments already received can be read back with its alert and evidence.
 *
 * Each sending case makes its own Sand Bench dataset and test case with a run-unique message id (TESFS<ts><rand>,
 * a unique creditor account so no velocity rule mixes runs) and removes both afterwards. What stays behind by design:
 * the payment, its decision, alert, case and evidence in the throwaway SFS, and the throwaway Sand Bench's run record,
 * both removed with the pair. These replace the five Sand Bench SIT records of 241-sfs-sanctions-decision-round-trip that the engine ran
 * as a probe of the Sand Bench web address (all failed, never reaching SFS).
 */
import { tagSource, type CaseDef, type SuiteDef } from './types.js';
import { BEARER, JIRA, READS_BASELINE, READ_ONLY_DATA, READ_POLL, caseDefaults, devLogin, tagsFor } from './sfs-case-kit.js';

const SFS = '{{int_sfs_api}}';
const SBE_API = '{{int_sbe_api}}';

export const SFS_INTEGRATION_SUITE: SuiteDef = { key: 'sfs-integration-sbe', name: 'Sand Bench and SFS together', description: 'Sand Bench sends payments to SFS over REST, Kafka, IBM MQ and FTP; SFS screens each one and its decision, alert and evidence are read back from SFS.', typeKey: 'integration', category: 'qa' };

const FILE = 'apps/api/src/catalog/sfs-integration-cases.ts';
const MSG = 'TESFS{{ts}}{{rand}}';
const SBE = { authorization: 'Bearer {{sbeToken}}' };
const LISTED = 'Ostrova Maritime Holding Co';
const CLEAN = 'Millbrook Supplies GmbH';

const CHANNELS = {
  API: { connection: 'sfs_api', channel: 'api', label: 'the REST intake', wait: 30000 },
  KAFKA: { connection: 'sfs_kafka', channel: 'kafka', label: 'Kafka', wait: 120000 },
  MQ: { connection: 'sfs_mq', channel: 'mq', label: 'IBM MQ', wait: 120000 },
  FTP: { connection: 'sfs_ftp', channel: 'ftp', label: 'FTP', wait: 180000 },
} as const;

function payment(listed: boolean) {
  return JSON.stringify({
    messageId: MSG, debtorName: 'Harbourview Trading Ltd', debtorAccount: 'GB00TESFSDEBTOR01', debtorCountry: 'GB',
    creditorName: listed ? LISTED : CLEAN, creditorAccount: `${listed ? 'CY' : 'DE'}00{{ts}}{{rand}}`, creditorCountry: listed ? 'CY' : 'DE',
    amount: 4825.5, currency: 'EUR', remittanceInfo: 'Invoice TE-SFS', paymentType: 'SEPA',
  });
}

function sendingCase(ch: keyof typeof CHANNELS, n: number, listed: boolean): CaseDef {
  const c = CHANNELS[ch];
  const key = `SFS-INT-${ch}-${String(n).padStart(3, '0')}`;
  const decision = listed ? 'BLOCK' : 'CLEAR';
  const sfsChecks = listed
    ? [
        { action: 'request', method: 'GET', url: SFS + '/v1/intake/messages/{{txId}}', headers: BEARER, expected_status: 200, poll: READ_POLL, expect_json: [{ path: 'status', equals: 'processed' }, { path: 'decision', equals: 'BLOCK' }, { path: 'alert_id', exists: true }, { path: 'channel', equals: c.channel }], save: { alertId: 'alert_id' }, description: 'SFS blocked it and raised an alert', text: 'Read the payment SFS received', expected_text: 'SFS processed it, blocked it and raised an alert.' },
        { action: 'request', method: 'GET', url: SFS + '/v1/alerts/{{alertId}}', headers: BEARER, expected_status: 200, poll: READ_POLL, description: 'the alert', text: 'Open the alert SFS raised', expected_text: 'The alert can be read.' },
        { action: 'request', method: 'GET', url: SFS + '/v1/alerts/{{alertId}}/evidence', headers: BEARER, expected_status: 200, poll: READ_POLL, description: 'the evidence behind the alert', text: 'Read the evidence SFS kept for the alert', expected_text: 'The evidence can be read.' },
      ]
    : [
        { action: 'request', method: 'GET', url: SFS + '/v1/intake/messages/{{txId}}', headers: BEARER, expected_status: 200, poll: READ_POLL, expect_json: [{ path: 'status', equals: 'processed' }, { path: 'decision', equals: 'CLEAR' }, { path: 'alert_id', equals: null }, { path: 'case_id', equals: null }], description: 'SFS cleared it and raised nothing', text: 'Read the payment SFS received', expected_text: 'SFS processed it, cleared it and raised no alert and no case.' },
      ];
  return caseDefaults({
    key, suiteKey: SFS_INTEGRATION_SUITE.key, testType: 'integration', method: 'http', timeoutSeconds: Math.ceil(c.wait / 1000) + 240,
    name: `Sand Bench sends a payment to ${listed ? 'a listed party' : 'nobody on a list'} over ${c.label} and SFS ${listed ? 'blocks' : 'clears'} it`,
    objective: listed
      ? `Prove the two products work together: a payment that Sand Bench sends over ${c.label} to a party on a sanctions list arrives in SFS, is blocked, and leaves an alert and its evidence a person can read.`
      : `Prove the two products work together: a payment that Sand Bench sends over ${c.label} to a party on no list arrives in SFS and is let through without raising anything.`,
    description: `On the throwaway pair (environment sfs-int-sandbox): sign in to Sand Bench (${SBE_API}) as admin, create a dataset of message type sfs.payment.v1 holding one payment with message id ${MSG} to ${listed ? LISTED : CLEAN} and a run-unique creditor account, create a Sand Bench test case on that dataset targeting the connection ${c.connection}, run it once and require one ${c.channel} delivery acknowledged. Then sign in to SFS as admin, poll GET ${SFS}/v1/intake/messages?q=<id>&channel=${c.channel} for up to ${c.wait / 1000} s, and read the record: status processed, decision ${decision}${listed ? ', an alert, the alert itself and its evidence (GET /v1/alerts/{id}/evidence)' : ', no alert and no case'}. Then read Sand Bench's correlation of its run with SFS and export the joint evidence report (GET ${SBE_API}/api/v1/runs/{id}/sfs-correlation and /sfs-evidence): one payment sent, read in full, with a digest. Cleanup deletes the Sand Bench test case and dataset.`,
    severity: 'critical', priority: 'p0',
    preconditions: 'A throwaway SFS and Sand Bench pair is up for this run (environment sfs-int-sandbox) and provisioned with infra/integration/sandbench/provision.mjs of the SFS repository: connections sfs_api, sfs_kafka, sfs_mq and sfs_ftp and message type sfs.payment.v1 exist in its Sand Bench, its SFS connectors report connected, and the watchlist version sfs-proving-v1 is active in its SFS. Its Sand Bench is at a build with the SFS bundle reads (Sand Bench PR #1001: run correlation and evidence). On any other environment the case stops before sending anything.',
    steps: [
      { action: 'request', method: 'POST', url: SBE_API + '/api/v1/session/login', body: { username: '{{sbe_admin_username}}', password: '{{sbe_admin_password}}' }, expected_status: 200, save: { sbeToken: 'token' }, description: 'Sand Bench sign-in', text: 'Sign in to Sand Bench as its administrator', expected_text: 'Sand Bench signs the administrator in.' },
      { action: 'request', method: 'POST', url: SBE_API + '/api/v1/datasets', headers: SBE, body: { name: `TE-SFS-INT-${ch}-{{ts}}-{{rand}}`, messageTypeCode: 'sfs.payment.v1' }, expected_status: 200, save: { dsId: 'id' }, description: 'a dataset of its own', text: 'Create a Sand Bench dataset for this run', expected_text: 'The dataset is created.' },
      { action: 'request', method: 'POST', url: SBE_API + '/api/v1/datasets/{{dsId}}/messages', headers: SBE, body: { messages: [{ name: MSG, format: 'json', content: payment(listed) }] }, expected_status: 200, expect_json: [{ path: 'stored', equals: 1 }], description: 'the payment', text: `Store one payment to ${listed ? 'the listed party' : 'an ordinary party'} in it`, expected_text: 'One payment is stored.' },
      { action: 'request', method: 'POST', url: SBE_API + '/api/v1/test-cases', headers: SBE, body: { name: `TE-SFS-INT-${ch}-{{ts}}-{{rand}}`, objective: 'Test Engine SFS integration case', datasetId: '{{dsId}}', setup: { target: { externalSystemId: c.connection } } }, expected_status: 200, save: { sbeCaseId: 'id' }, description: `a Sand Bench case sending over ${c.connection}`, text: `Create a Sand Bench test case that sends it over the ${c.connection} connection`, expected_text: 'The test case is created.' },
      { action: 'request', method: 'POST', url: SBE_API + '/api/v1/test-cases/{{sbeCaseId}}/run', headers: SBE, body: { count: 1 }, expected_status: 200, save: { sbeRunId: 'run.runId' }, description: 'Sand Bench sends the payment', text: 'Run the Sand Bench test case', expected_text: 'Sand Bench sends the payment.' },
      { action: 'request', method: 'GET', url: SBE_API + '/api/v1/runs/{{sbeRunId}}/deliveries', headers: SBE, expected_status: 200, expect_json: [{ path: 'data.0.channel', equals: c.channel }, { path: 'data.0.status', equals: 'acknowledged' }], description: 'the delivery was acknowledged', text: 'Read what Sand Bench delivered', expected_text: `One ${c.channel} delivery, acknowledged.` },
      devLogin('admin', SFS),
      { action: 'request', method: 'GET', url: `${SFS}/v1/intake/messages?q=${MSG}&channel=${c.channel}`, headers: BEARER, expected_status: 200, poll: { timeout_ms: c.wait, interval_ms: 2000 }, expect_json: [{ path: 'items', min_length: 1 }, { path: 'items.0.message_id', equals: MSG }], save: { txId: 'items.0.transaction_id' }, description: 'SFS received it', text: 'Wait until SFS lists the payment', expected_text: `SFS lists the payment it received over ${c.label}.` },
      ...sfsChecks,
      // Sand Bench's side of the same evidence (Sand Bench KAN-2848/KAN-2849): its run joined to what SFS decided.
      { action: 'request', method: 'GET', url: `${SBE_API}/api/v1/runs/{{sbeRunId}}/sfs-correlation?systemId=${c.connection}`, headers: SBE, expected_status: 200, expect_json: [{ path: 'data.summary.sent', equals: 1 }, { path: 'data.summary.truncated', equals: false }, { path: 'data.rows', min_length: 1 }], description: 'Sand Bench correlates its run with SFS', text: 'Ask Sand Bench to match its run against SFS', expected_text: 'Sand Bench reports the one payment it sent, read in full.' },
      { action: 'request', method: 'GET', url: `${SBE_API}/api/v1/runs/{{sbeRunId}}/sfs-evidence?systemId=${c.connection}&format=json`, headers: SBE, expected_status: 200, expect_json: [{ path: 'data.kind', equals: 'sfs-bundle-evidence' }, { path: 'data.digest', exists: true }, { path: 'data.summary.sent', equals: 1 }], description: 'Sand Bench exports the joint evidence', text: 'Export the Sand Bench and SFS evidence report for the run', expected_text: 'The report covers the payment and carries its digest.' },
    ],
    cleanupSteps: [
      { action: 'request', method: 'GET', url: SBE_API + '/api/v1/test-cases/{{sbeCaseId}}', headers: SBE, expected_status: 200, save: { sbeCaseEtag: 'data.etag' }, skip_if_missing: ['sbeCaseId', 'sbeToken'], description: 'read the case version' },
      { action: 'request', method: 'DELETE', url: SBE_API + '/api/v1/test-cases/{{sbeCaseId}}', headers: { ...SBE, 'if-match': '{{sbeCaseEtag}}' }, expected_status: [200, 204, 404], skip_if_missing: ['sbeCaseId', 'sbeCaseEtag'], description: 'remove the Sand Bench case' },
      { action: 'request', method: 'GET', url: SBE_API + '/api/v1/datasets/{{dsId}}', headers: SBE, expected_status: 200, save: { dsEtag: 'etag' }, skip_if_missing: ['dsId', 'sbeToken'], description: 'read the dataset version' },
      { action: 'request', method: 'DELETE', url: SBE_API + '/api/v1/datasets/{{dsId}}', headers: { ...SBE, 'if-match': '{{dsEtag}}' }, expected_status: [200, 204, 404], skip_if_missing: ['dsId', 'dsEtag'], description: 'remove the Sand Bench dataset' },
    ],
    cleanupTimeoutSeconds: 60,
    tags: tagsFor(JIRA.integration, 'sandbox-only', 'sends-payments', 'layer:integration', 'sand-bench', `channel:${c.channel}`, `decision:${decision.toLowerCase()}`, `jira:${JIRA.families}`),
    dataProfile: { profile: 'synthetic', data: `One payment, message id ${MSG}, from Harbourview Trading Ltd to ${listed ? `${LISTED} (OFAC-1001)` : CLEAN}, EUR 4825.50, run-unique creditor account.`, source: 'infra/integration/sandbench/scenarios/watchlists.json in the SFS repository' },
    environment: 'sfs-int-sandbox',
    expected: listed ? 'SFS blocks the payment, raises an alert and keeps its evidence.' : 'SFS clears the payment and raises nothing.',
    knownWorkarounds: 'Provision the throwaway pair again (provision.mjs with SFS_API and SBE_API pointing at it) if a connection or the message type is missing; after a first activation wait for the decision queue and outbound directory to drain.',
    commonFailureCauses: 'The throwaway pair is down or not provisioned; an SFS connector is not connected (check GET /v1/intake/channels); the FTP server signs in slowly on a loaded host; the deployed SFS is older than the evidence feature (GSFSE-1630).',
    flakinessNotes: 'The broker channels decide in seconds to tens of seconds; FTP polls every 3 s and its sign-in can take seconds on a loaded host.',
  });
}

const read = (n: number, name: string, objective: string, description: string, steps: unknown[], expected: string): CaseDef => caseDefaults({
  key: `SFS-INT-READ-${String(n).padStart(3, '0')}`, name, objective, description, suiteKey: SFS_INTEGRATION_SUITE.key,
  testType: 'integration', method: 'http', severity: 'high', priority: 'p1', timeoutSeconds: 90,
  preconditions: 'The SFS API runs with the dev environment setting. On the integration stack its connectors are configured.',
  steps, tags: tagsFor(JIRA.integration, 'read-only', 'layer:integration', `jira:${JIRA.families}`), dataProfile: READ_ONLY_DATA, expected,
  atomicityNote: READS_BASELINE,
});

const READS: CaseDef[] = [
  read(1, 'SFS reports every intake channel and its state', 'Check that SFS says which channels it takes payments in on and whether each is connected, so a person can tell a broken connector from a quiet one.',
    'Signed in as admin, GET {{api}}/v1/intake/channels answers 200 with a list of channels, each with a state.',
    [devLogin('admin'), { action: 'request', method: 'GET', url: '{{api}}/v1/intake/channels', headers: BEARER, expected_status: 200, poll: READ_POLL, description: 'intake channels' }],
    'SFS lists its channels and their state.'),
  read(2, 'SFS reports intake figures for the last day', 'Check that SFS can say how many payments it took in and how it decided them, which the payment monitor shows.',
    'Signed in as admin, GET {{api}}/v1/intake/stats?window=24h answers 200.',
    [devLogin('admin'), { action: 'request', method: 'GET', url: '{{api}}/v1/intake/stats?window=24h', headers: BEARER, expected_status: 200, poll: READ_POLL, description: 'intake figures' }],
    'SFS reports its intake figures.'),
  read(3, 'A blocked payment SFS already received can be traced to its alert and evidence', 'Check that for a payment SFS blocked earlier, a person can follow it from the payment to its alert and to the evidence SFS kept.',
    'Signed in as admin, GET {{api}}/v1/intake/messages?decision=BLOCK&limit=1 (a precondition: skipped when SFS holds none), then GET /v1/intake/messages/{transaction_id} with an alert_id, GET /v1/alerts/{alert_id} and GET /v1/alerts/{alert_id}/evidence, each 200.',
    [devLogin('admin'),
      { action: 'request', method: 'GET', url: '{{api}}/v1/intake/messages?decision=BLOCK&limit=1', headers: BEARER, expected_status: 200, poll: READ_POLL, expect_json: [{ path: 'items', min_length: 1 }], save: { txId: 'items.0.transaction_id' }, precondition: true, description: 'a blocked payment exists', text: 'Find a payment SFS blocked', expected_text: 'SFS holds at least one blocked payment.' },
      { action: 'request', method: 'GET', url: '{{api}}/v1/intake/messages/{{txId}}', headers: BEARER, expected_status: 200, poll: READ_POLL, expect_json: [{ path: 'decision', equals: 'BLOCK' }, { path: 'alert_id', exists: true }], save: { alertId: 'alert_id' }, description: 'the blocked payment names its alert' },
      { action: 'request', method: 'GET', url: '{{api}}/v1/alerts/{{alertId}}', headers: BEARER, expected_status: 200, poll: READ_POLL, description: 'the alert' },
      { action: 'request', method: 'GET', url: '{{api}}/v1/alerts/{{alertId}}/evidence', headers: BEARER, expected_status: 200, poll: READ_POLL, description: 'the evidence' }],
    'The blocked payment leads to its alert and its evidence.'),
];

export const SFS_INTEGRATION_SUITES: SuiteDef[] = [SFS_INTEGRATION_SUITE];
export const SFS_INTEGRATION_CASES: CaseDef[] = tagSource(FILE.split('/').pop()!, [
  sendingCase('API', 1, true),
  sendingCase('API', 2, false),
  sendingCase('KAFKA', 1, true),
  sendingCase('MQ', 1, true),
  sendingCase('FTP', 1, true),
  ...READS,
]);
