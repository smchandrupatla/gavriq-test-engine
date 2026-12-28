/**
 * Shared pieces of the SFS (gavriq-sfs-enterprise) catalogue: sign-in steps, the
 * screening-list baseline check, synthetic payments and the story/requirement
 * tags that tie every case to the SFS backlog.
 *
 * Verified 2026-12-26 against SFS platform-api built from gavriq-sfs-enterprise
 * commit 7b916ec (main at f6d3628 did not compile: services/audit/audit.go names
 * an undefined chainHead after the GSFSE-1637 merge; the HTTP routes are the same
 * in both), run in the dev environment on a loopback port with the intake machine
 * key, and against App Assist (apps/app-assist, npm start, no identity provider).
 * The Kafka intake path was verified with Redpanda v24.2.12 and its REST proxy.
 *
 * Variables every SFS environment carries (seed-realistic-catalog.ts SFS_*_VARS):
 *   {{api}}          platform-api, e.g. http://127.0.0.1:8080
 *   {{web}}          the SFS web console (nginx), e.g. http://127.0.0.1:8088
 *   {{appAssist}}    App Assist, e.g. http://127.0.0.1:8787
 *   {{kafkaRest}}    the broker's REST proxy (integration environment only; empty elsewhere)
 *   {{sfs_maker}} {{sfs_checker}} {{sfs_analyst}} {{sfs_auditor}}  the dev-only demo personas (AD-28)
 *   {{sfs_password}} the dev-only demo password, never stored: the worker reads SFS_DEV_PASSWORD
 *   {{sfs_intake_key}} the intake machine key, never stored: the worker reads SFS_INTAKE_API_KEY
 *
 * Personas are names, not secrets, and come from variables so the catalogue never
 * hard-codes a username in a step body. SFS dev sessions are bearer tokens that do
 * not end each other, so cases signed in as the same persona run in parallel.
 */
import type { CaseDef } from './types.js';

export const SFS_APP = 'gavriq-sfs-enterprise';
export const SFS_BACKLOG = 'https://github.com/gavriqlabsglobal/gavriq-sfs-enterprise/blob/main/docs/backlog/backlog.json';
export const SFS_EVENT_STORIES = 'https://github.com/gavriqlabsglobal/gavriq-sfs-enterprise/blob/main/docs/backlog/stories.md';

export type Persona = 'maker' | 'checker' | 'analyst' | 'auditor';

const PERSONA_WORDS: Record<Persona, string> = {
  maker: 'the administrator (the person who makes changes)',
  checker: 'the checker (the second person who approves changes)',
  analyst: 'the analyst (who may only triage alerts)',
  auditor: 'the auditor (who may only read the audit trail and insights)',
};

/** Signs in as one dev-only demo persona and saves its session token as {{<persona>_token}}. */
export function signIn(who: Persona) {
  return {
    action: 'request', method: 'POST', url: '{{api}}/v1/auth/dev-login',
    body: { username: `{{sfs_${who}}}`, password: '{{sfs_password}}' },
    expected_status: 200,
    expect_json: [{ path: 'token', exists: true }, { path: 'env', equals: 'dev' }],
    save: { [`${who}_token`]: 'token' },
    description: `dev-login as the ${who} persona`,
    text: `Sign in as ${PERSONA_WORDS[who]}`,
    expected: 'The sign-in is accepted and the application hands back a session for the next steps.',
    testData: 'The demo persona and the demo password of the development environment',
  };
}

export const bearer = (who: Persona) => ({ authorization: `Bearer {{${who}_token}}` });

/**
 * HTTP Basic for the Kafka desk and the MQ desk, which require a login (docs/desk-login.md in each desk). The account
 * is the desks' published default, admin / password, the owner's choice for these local test tools, so it is not a
 * secret of the run. A desk started with DESK_ADMIN_USER / DESK_ADMIN_PASSWORD set needs this header changed.
 */
export const deskLogin = { authorization: `Basic ${Buffer.from('admin:password').toString('base64')}` };

/** The SFS baseline needs one screening list in force; without one the case is skipped, not failed. */
export function listInForce(who: Persona = 'maker') {
  return {
    action: 'request', method: 'GET', url: '{{api}}/v1/lists/versions', headers: bearer(who),
    expected_status: 200,
    expect_json: [{ path: 'items', some: { status: 'active' } }],
    precondition: true,
    description: 'baseline: at least one screening list version is active',
    text: 'Check that a screening list is in force for the bank',
    expected: 'At least one list is in force. If none is, the test is skipped: provision the target first (infra/integration/sandbench/provision.mjs).',
  };
}

/**
 * A canonical synthetic payment between two made-up parties that match no list entry. The creditor account is
 * unique to the case run ({{rand}}): the provisioned velocity rule RULE-VELOCITY-MULE alerts on five payments an
 * hour to one creditor account, which a shared account reached after a few cases (L1 trial, 26 Dec 2026).
 */
export function cleanPayment(messageId: string, amount = '1250.00') {
  return {
    messageId, debtorName: 'Corvane Textiles Ltd', debtorAccount: 'GB00TEST00000000000001',
    creditorName: 'Lumora Freight GmbH', creditorAccount: 'DE00TEST{{rand}}0000002', amount, currency: 'EUR',
  };
}

/** The same payment to the made-up listed entity that the provisioned list holds (an exact-name hit). */
export function listedPayment(messageId: string) {
  return { ...cleanPayment(messageId), creditorName: 'Veltrano Holdings Ltd' };
}

export const PAYMENT_DATA = 'One synthetic EUR payment between two made-up companies, with a message id unique to the run';

/** The problem answer SFS gives on every refusal (RFC 9457 problem details). */
export function problemOf(slug: string) {
  return [{ path: 'type', equals: `https://problems.gavriq-sfs.example/${slug}` }, { path: 'request_id', exists: true }];
}
export const PROBLEM_HEADER = [{ name: 'content-type', contains: 'application/problem+json' }];

/** Payment records, alerts and cases have no delete route in SFS: every record the case makes carries its own id. */
export const NO_INTAKE_DELETE: NonNullable<CaseDef['atomicityNote']> = {
  reason: 'no-cleanup-endpoint',
  detail: 'SFS has no delete route for an intake record, alert or case; the case uses a message id unique to the run that no other case reads, and the retention sweep (7 days) removes raw records.',
};

/** Tags that tie a case to its SFS story, its requirement ids and the catalogue action it exercises. */
export function trace(stories: string[], requirements: string[], actions: string[] = []): string[] {
  return [
    'sfs', SFS_APP,
    ...stories.map((s) => `story:${s}`),
    ...requirements.map((r) => `req:${r}`),
    ...actions.map((a) => `action:${a}`),
  ];
}

/** Attachments: the SFS story list the case is traced to. */
export function storyLinks(stories: string[]) {
  const evt = stories.some((s) => s.startsWith('ST-EVT-'));
  return [{ name: `SFS stories ${stories.join(', ')}`, url: evt ? SFS_EVENT_STORIES : SFS_BACKLOG }];
}
