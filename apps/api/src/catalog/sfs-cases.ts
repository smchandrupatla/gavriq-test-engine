/**
 * GAVRIQ SFS Enterprise (gavriq-sfs-enterprise) — catalogue.
 *
 * The sanctions and fraud screening platform registered as an application under
 * test, the same way Sand Bench and the engine itself are (targets/
 * gavriq-sfs-enterprise/target.json, seed-realistic-catalog.ts). Cases target the
 * SFS platform API ({{api}}), the SFS web console ({{web}}) and App Assist
 * ({{appAssist}}) of the selected environment:
 *
 *   gavriq-sfs-enterprise-local        the local Docker deploy (infra/deploy/platform-compose.yaml,
 *                                      scripts/local-deploy.sh for App Assist), every port on 127.0.0.1
 *   gavriq-sfs-enterprise-integration  the Sand Bench integration environment (infra/integration/sandbench):
 *                                      the same SFS ports plus Kafka, IBM MQ and FTP, lists provisioned
 *
 * No production environment is registered: SFS dev sign-in (AD-28) is refused outside
 * the dev class, and these cases sign in with the dev-only demo personas.
 *
 *   sfs-kit.ts               sign-in, baseline, synthetic payments, story/requirement tags
 *   sfs-platform-cases.ts    health, sign-in closed behaviour, API intake, audit, tenancy, access
 *   sfs-eventing-cases.ts    channel intake (Kafka, MQ, FTP) and the event framework (EP-42 EVT)
 *
 * Cases for features SFS has not built yet carry CaseDef.specifiedOnly: they are
 * seeded as drafts still to be automated and no planner queues them.
 */
import { tagSource, type CaseDef, type SuiteDef, type TypeMeta } from './types.js';
import { SFS_PLATFORM_CASES } from './sfs-platform-cases.js';
import { SFS_EVENTING_CASES } from './sfs-eventing-cases.js';
import { writesData } from '../run-guards.js';

export const SFS_TYPES: TypeMeta[] = [
  { key: 'smoke', label: 'Smoke tests', subtitle: 'The screening service, its console and App Assist answer after a deploy.', category: 'qa' },
  { key: 'api', label: 'API tests', subtitle: 'Sign-in and access: who may do what, and what is refused.', category: 'qa' },
  { key: 'integration', label: 'Integration tests', subtitle: 'Payments in over the API, Kafka, MQ and FTP, and events out to every channel.', category: 'qa' },
  { key: 'compliance', label: 'Compliance tests', subtitle: 'The audit trail records every action and refusal and stays unbroken.', category: 'qc' },
  { key: 'penTesting', label: 'Penetration tests', subtitle: 'One bank can never reach another bank\'s data.', category: 'qc' },
];

export const SFS_SUITES: SuiteDef[] = [
  { key: 'sfs-smoke', name: 'SFS smoke', description: 'Liveness and readiness, the standard error answer, protective headers, the console sign-in page and App Assist\'s honest health.', typeKey: 'smoke', category: 'qa' },
  { key: 'sfs-sign-in', name: 'SFS sign-in stays closed', description: 'No credentials, forged tokens and wrong passwords are refused; App Assist sends sign-in to the identity provider and keeps its pages closed.', typeKey: 'api', category: 'qa' },
  { key: 'sfs-access', name: 'SFS access refusals', description: 'Role and maker-checker refusals: analysts cannot load lists or read dead letters, and no one approves their own list.', typeKey: 'api', category: 'qa' },
  { key: 'sfs-intake-api', name: 'SFS payment intake over the API', description: 'Clean, listed, duplicate, incomplete and oversize payments; people and the machine key; masking; fail closed without a list.', typeKey: 'integration', category: 'qa' },
  { key: 'sfs-intake-channels', name: 'SFS intake over Kafka, MQ and FTP', description: 'The channel table and the connectors; a payment through Kafka. MQ and FTP end to end are specified until the desks can reach SFS.', typeKey: 'integration', category: 'qa' },
  { key: 'sfs-event-framework', name: 'SFS event framework (specified)', description: 'Every action emits one event, delivered to Kafka, MQ, CSV over SFTP, webhooks and the pull feed, with replay and dead letters. Specified until epic EP-42 lands.', typeKey: 'integration', category: 'qa' },
  { key: 'sfs-audit', name: 'SFS audit integrity', description: 'The hash-chained audit trail verifies, records submissions and refusals, and is closed to analysts.', typeKey: 'compliance', category: 'qc' },
  { key: 'sfs-tenancy', name: 'SFS tenancy isolation', description: 'Another bank\'s records, registration and cases are invisible; a caller-supplied bank is ignored.', typeKey: 'penTesting', category: 'qc' },
];

// The standing stacks refuse writes (GSFSE-2133), so a platform case that writes runs on the throwaway SFS API instead.
const onSandbox = (c: CaseDef): CaseDef =>
  c.environment || !writesData({ steps: c.steps, validation_rules: { cleanup_steps: c.cleanupSteps } }) ? c
    : { ...JSON.parse(JSON.stringify(c).replaceAll('{{api}}', '{{sandbox_api}}')), environment: 'sfs-sandbox' };

export const SFS_CASES: CaseDef[] = [
  ...tagSource('sfs-platform-cases.ts', SFS_PLATFORM_CASES.map(onSandbox)),
  ...tagSource('sfs-eventing-cases.ts', SFS_EVENTING_CASES),
];
