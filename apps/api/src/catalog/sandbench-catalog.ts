/** The complete seeded Sand Bench inventory, shared by seeding and quality checks. */
import { SANDBENCH_CASES, SANDBENCH_SUITES } from './sandbench-cases.js';
import { SANDBENCH_PORTAL_CASES, SANDBENCH_PORTAL_SUITES } from './sandbench-portal-cases.js';
import { SANDBENCH_API_COVERAGE_CASES, SANDBENCH_API_COVERAGE_SUITE } from './sandbench-api-coverage-cases.js';
import { SANDBENCH_EVENT_RT_CASES, SANDBENCH_EVENT_RT_SUITES } from './sandbench-event-roundtrip-cases.js';
import { SANDBENCH_PENDING_CASES, SANDBENCH_PENDING_SUITE } from './sandbench-pending-feature-cases.js';
import { SANDBENCH_RESILIENCE_CASES, SANDBENCH_RESILIENCE_SUITE } from './sandbench-resilience-cases.js';
import { SANDBENCH_E2E_JOURNEY_CASES, SANDBENCH_E2E_JOURNEY_SUITES } from './sandbench-e2e-journey-cases.js';
import { SANDBENCH_DBVIEWER_ACCESS_CASES } from './sandbench-dbviewer-access-cases.js';
import { SB_NEW_GUI_ANALYTICS_CASES, SB_NEW_GUI_ANALYTICS_SUITE } from './sandbench-new-gui-analytics-cases.js';
import { SB_NEW_GUI_CONFIG_CASES, SB_NEW_GUI_CONFIG_SUITE } from './sandbench-new-gui-configuration-cases.js';
import { SB_NEW_GUI_DATA_CASES, SB_NEW_GUI_DATA_SUITE } from './sandbench-new-gui-data-cases.js';
import { SB_NEW_GUI_MSG_CASES, SB_NEW_GUI_MSG_SUITE } from './sandbench-new-gui-message-cases.js';
import { SB_NEW_GUI_RS_CASES, SB_NEW_GUI_RS_SUITE } from './sandbench-new-gui-rs-cases.js';
import { SB_NEW_GUI_TZ_CASES, SB_NEW_GUI_TZ_SUITE } from './sandbench-new-gui-tz-cases.js';
import { SB_NEW_GUI_ACCT_CASES, SB_NEW_GUI_ACCT_SUITE } from './sandbench-new-gui-account-cases.js';
import { SB_NEW_ENDURANCE_CASES, SB_NEW_ENDURANCE_SUITE } from './sandbench-new-endurance-cases.js';
import { SB_NEW_INT_FTP_CASES, SB_NEW_INT_FTP_SUITE } from './sandbench-new-int-ftp-cases.js';
import { SB_NEW_INT_KAFKA_CASES, SB_NEW_INT_KAFKA_SUITE } from './sandbench-new-int-kafka-cases.js';
import { SB_NEW_INT_MQ_CASES, SB_NEW_INT_MQ_SUITE } from './sandbench-new-int-mq-cases.js';
import { SB_NEW_INT_APIDESK_CASES, SB_NEW_INT_APIDESK_SUITE } from './sandbench-new-int-apidesk-cases.js';
import { SB_NEW_INT_EVENTS_CASES, SB_NEW_INT_EVENTS_SUITE } from './sandbench-new-int-events-cases.js';
import { SB_NEW_INT_TOOLS_CASES, SB_NEW_INT_TOOLS_SUITE } from './sandbench-new-int-tools-cases.js';
import { SB_NEW_FN_FLOWS_CASES, SB_NEW_FN_FLOWS_SUITE } from './sandbench-new-functional-flows-cases.js';
import { SB_NEW_SEL_ADMIN_CASES, SB_NEW_SEL_ADMIN_SUITE } from './sandbench-new-selenium-admin-cases.js';
import { SB_NEW_SEL_DATA_CASES, SB_NEW_SEL_DATA_SUITE } from './sandbench-new-selenium-data-cases.js';
import { SB_NEW_SEL_MSG_CASES, SB_NEW_SEL_MSG_SUITE } from './sandbench-new-selenium-message-cases.js';
import { SB_NEW_SEL_RPT_CASES, SB_NEW_SEL_RPT_SUITE } from './sandbench-new-selenium-reports-cases.js';
import { SB_NEW_API_A_CASES, SB_NEW_API_A_SUITE } from './sandbench-new-api-a-cases.js';
import { SB_NEW_API_B_CASES, SB_NEW_API_B_SUITE } from './sandbench-new-api-b-cases.js';
import { SB_NEW_API_PERM_CASES, SB_NEW_API_PERM_SUITE } from './sandbench-new-api-permission-cases.js';
import { SB_NEW_API_HIST_CASES, SB_NEW_API_HIST_SUITE } from './sandbench-new-api-history-cases.js';
import { SB_NEW_API_ACT_CASES, SB_NEW_API_ACT_SUITE } from './sandbench-new-api-actions-cases.js';
import { SB_NEW_INT_EDGES_CASES, SB_NEW_INT_EDGES_SUITE } from './sandbench-new-int-desk-edges-cases.js';
import { SB_NEW_SOAK_CASES, SB_NEW_SOAK_SUITE } from './sandbench-new-soak-cases.js';
import { SB_NEW_GUI_AA_CASES, SB_NEW_GUI_AA_SUITE } from './sandbench-new-gui-appassist-cases.js';
import { withSignInGate } from './sandbench-require-sign-in.js';
import { withPatientTimeouts } from './patient-timeouts.js';
import type { CaseDef, SuiteDef } from './types.js';

export const SANDBENCH_ALL_CASES: CaseDef[] = withPatientTimeouts(withSignInGate([
  ...SANDBENCH_CASES,
  ...SANDBENCH_PORTAL_CASES,
  ...SANDBENCH_API_COVERAGE_CASES,
  ...SANDBENCH_EVENT_RT_CASES,
  ...SANDBENCH_PENDING_CASES,
  ...SANDBENCH_RESILIENCE_CASES,
  ...SANDBENCH_E2E_JOURNEY_CASES,
  ...SANDBENCH_DBVIEWER_ACCESS_CASES,
  ...SB_NEW_GUI_ANALYTICS_CASES,
  ...SB_NEW_GUI_CONFIG_CASES,
  ...SB_NEW_GUI_DATA_CASES,
  ...SB_NEW_GUI_MSG_CASES,
  ...SB_NEW_GUI_RS_CASES,
  ...SB_NEW_GUI_TZ_CASES,
  ...SB_NEW_GUI_ACCT_CASES,
  ...SB_NEW_ENDURANCE_CASES,
  ...SB_NEW_INT_FTP_CASES,
  ...SB_NEW_INT_KAFKA_CASES,
  ...SB_NEW_INT_MQ_CASES,
  ...SB_NEW_INT_APIDESK_CASES,
  ...SB_NEW_INT_EVENTS_CASES,
  ...SB_NEW_INT_TOOLS_CASES,
  ...SB_NEW_FN_FLOWS_CASES,
  ...SB_NEW_SEL_ADMIN_CASES,
  ...SB_NEW_SEL_DATA_CASES,
  ...SB_NEW_SEL_MSG_CASES,
  ...SB_NEW_SEL_RPT_CASES,
  ...SB_NEW_API_A_CASES,
  ...SB_NEW_API_B_CASES,
  ...SB_NEW_API_PERM_CASES,
  ...SB_NEW_API_HIST_CASES,
  ...SB_NEW_API_ACT_CASES,
  ...SB_NEW_INT_EDGES_CASES,
  ...SB_NEW_SOAK_CASES,
  ...SB_NEW_GUI_AA_CASES,
]));

export const SANDBENCH_ALL_SUITES: SuiteDef[] = [
  ...SANDBENCH_SUITES,
  ...SANDBENCH_PORTAL_SUITES,
  SANDBENCH_API_COVERAGE_SUITE,
  ...SANDBENCH_EVENT_RT_SUITES,
  SANDBENCH_PENDING_SUITE,
  SANDBENCH_RESILIENCE_SUITE,
  ...SANDBENCH_E2E_JOURNEY_SUITES,
  SB_NEW_GUI_ANALYTICS_SUITE,
  SB_NEW_GUI_CONFIG_SUITE,
  SB_NEW_GUI_DATA_SUITE,
  SB_NEW_GUI_MSG_SUITE,
  SB_NEW_GUI_RS_SUITE,
  SB_NEW_GUI_TZ_SUITE,
  SB_NEW_GUI_ACCT_SUITE,
  SB_NEW_ENDURANCE_SUITE,
  SB_NEW_INT_FTP_SUITE,
  SB_NEW_INT_KAFKA_SUITE,
  SB_NEW_INT_MQ_SUITE,
  SB_NEW_INT_APIDESK_SUITE,
  SB_NEW_INT_EVENTS_SUITE,
  SB_NEW_INT_TOOLS_SUITE,
  SB_NEW_FN_FLOWS_SUITE,
  SB_NEW_SEL_ADMIN_SUITE,
  SB_NEW_SEL_DATA_SUITE,
  SB_NEW_SEL_MSG_SUITE,
  SB_NEW_SEL_RPT_SUITE,
  SB_NEW_API_A_SUITE,
  SB_NEW_API_B_SUITE,
  SB_NEW_API_PERM_SUITE,
  SB_NEW_API_HIST_SUITE,
  SB_NEW_API_ACT_SUITE,
  SB_NEW_INT_EDGES_SUITE,
  SB_NEW_SOAK_SUITE,
  SB_NEW_GUI_AA_SUITE,
];
