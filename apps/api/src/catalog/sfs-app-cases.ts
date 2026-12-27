/**
 * The generated SFS catalogue of application `gavriq-sfs-enterprise`: GAVRIQ SFS Enterprise (sanctions and fraud screening) as an application under test
 * (EP-49 GSFSE-1732; S-H1 GSFSE-1740, S-H2 GSFSE-1761, S-H3 GSFSE-1791). The same strategy as `sand-bench`:
 * typed CaseDef catalogues, seeded by seed-realistic-catalog.ts, run by the http and playwright workers.
 *
 *   sfs-api-cases.ts           smoke, one contract case per OpenAPI operation, the persona matrix
 *   sfs-gui-cases.ts           console journeys, the 54-page viewport matrix, accessibility smoke
 *   sfs-integration-cases.ts   Sand Bench sends payments, SFS screens them
 *
 * The cases are generated from sfs-contract-baseline.json; refresh it with
 * `npx tsx scripts/sfs-contract-baseline.mts --sfs-repo <dir> --write` and check for drift with `--check`.
 *
 * Environments (sfs-environments.ts): sfs-local and sfs-sbe-preprod (standing stacks, reads only), sfs-sandbox (a
 * throwaway SFS API for the contract writes) and sfs-int-sandbox (a throwaway SFS and Sand Bench pair for the payment
 * sends). Case safety classes and target variables: sfs-case-kit.ts.
 */
import type { CaseDef, SuiteDef, TypeMeta } from './types.js';
import { SFS_API_CASES, SFS_API_SUITES } from './sfs-api-cases.js';
import { SFS_GUI_CASES, SFS_GUI_SUITES } from './sfs-gui-cases.js';
import { SFS_INTEGRATION_CASES, SFS_INTEGRATION_SUITES } from './sfs-integration-cases.js';

export { SFS_VIEWPORTS, sfsWidthPattern } from './sfs-case-kit.js';

export const SFS_APP_TYPES: TypeMeta[] = [
  { key: 'smoke', label: 'Smoke tests', subtitle: 'The SFS API, console and App Assist answer, and a dev persona can sign in.', category: 'qa' },
  { key: 'api', label: 'API contract tests', subtitle: 'One case per operation of the SFS platform API contract.', category: 'qa' },
  { key: 'usecase', label: 'Console journeys', subtitle: 'Each native SFS console page opened by the persona it is for.', category: 'qa' },
  { key: 'integration', label: 'Sand Bench and SFS together', subtitle: 'Payments sent from Sand Bench over REST, Kafka, IBM MQ and FTP, screened by SFS.', category: 'qa' },
  { key: 'penTesting', label: 'Access by persona', subtitle: 'Every protected read as each dev persona and anonymously.', category: 'qc' },
  { key: 'compatibility', label: 'Screen sizes', subtitle: 'All 54 console pages at eleven window sizes.', category: 'qc' },
  { key: 'compliance', label: 'Accessibility smoke', subtitle: 'Structural accessibility checks on every console page.', category: 'qc' },
];

export const SFS_ALL_SUITES: SuiteDef[] = [...SFS_API_SUITES, ...SFS_GUI_SUITES, ...SFS_INTEGRATION_SUITES];
export const SFS_ALL_CASES: CaseDef[] = [...SFS_API_CASES, ...SFS_GUI_CASES, ...SFS_INTEGRATION_CASES];
