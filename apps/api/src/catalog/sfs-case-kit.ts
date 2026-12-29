/**
 * Shared pieces of the SFS catalogue (application `gavriq-sfs-enterprise`, EP-49 GSFSE-1732).
 *
 * Targets come from the selected environment's config.vars:
 *   {{api}}          SFS platform API            sfs-local: 127.0.0.1:8080
 *   {{web}}          SFS console                 sfs-local: 127.0.0.1:8088 (pages under /sfs/screens/)
 *   {{appAssist}}    SFS App Assist              sfs-local: 127.0.0.1:8787
 *   {{sandbox_api}}  a throwaway SFS API         only on sfs-sandbox: the contract write cases
 *   {{int_sfs_api}}  a throwaway SFS API         only on sfs-int-sandbox (a throwaway pair started for the run):
 *   {{int_sbe_api}}  a throwaway Sand Bench API  the cases that send payments from Sand Bench into SFS
 * A write case calls only these, so on a standing stack it stops at the worker's pre-flight check (unresolved
 * variable) before anything is sent; the engine also refuses it there (write_api: prohibited, run-guards.ts).
 *   {{sfs_password}} the dev personas' password (PLATFORM_ENV=dev only), never stored: the worker reads it from
 *                    SFS_DEV_PASSWORD (environment config.secret_env)
 *
 * Every case carries exactly one safety class tag:
 *   read-only       reads only (GET), plus the dev sign-in; safe on every standing stack
 *   sandbox-only    writes; calls only a throwaway target ({{sandbox_api}}, or {{int_sfs_api}} and {{int_sbe_api}}).
 *                   The cases that send payments also carry sends-payments.
 */
import type { CaseDef, DataProfile } from './types.js';

/** Jira keys (GSFSE) the cases trace to. */
export const JIRA = {
  epic: 'GSFSE-1732', // EP-49 Test Engine application for SFS
  app: 'GSFSE-1740', // S-H1 sfs application type and environments
  catalogue: 'GSFSE-1761', // S-H2 SFS case catalogue
  integration: 'GSFSE-1791', // S-H3 SFS and Sand Bench integration cases
  contract: 'GSFSE-1863', // S-D6 one contract case per operation
  authz: 'GSFSE-1878', // S-D7 authorization matrix
  viewport: 'GSFSE-1891', // S-D8 viewport matrix over the 54 pages
  journeys: 'GSFSE-1898', // S-D9 journey cases
  families: 'GSFSE-1904', // S-D10 integration families
  a11y: 'GSFSE-1919', // S-D11 accessibility and visual evidence
} as const;

export type Safety = 'read-only' | 'sandbox-only';
export const tagsFor = (jira: string, safety: Safety, ...more: string[]) => ['sfs', `jira:${jira}`, `jira:${JIRA.epic}`, safety, ...more];

export const PERSONA_LABEL: Record<string, string> = {
  admin: 'the administrator (maker)',
  checker: 'the checker (second person)',
  analyst: 'the analyst',
  investigator: 'the investigator',
  mlro: 'the money laundering reporting officer',
  auditor: 'the auditor',
  auditsec: 'the audit security officer',
};

/** Signs in to SFS through the dev sign-in as one of its six dev personas and keeps the session for later steps. */
export function devLogin(persona: string, base = '{{api}}') {
  return {
    action: 'request', method: 'POST', url: `${base}/v1/auth/dev-login`,
    body: { username: persona, password: '{{sfs_password}}' },
    expected_status: 200,
    expect_json: [{ path: 'token', exists: true }, { path: 'user.username', equals: persona }],
    save: { sfsToken: 'token' },
    text: `Sign in to SFS as ${PERSONA_LABEL[persona] || persona}`,
    expected_text: 'SFS accepts the sign-in and hands back a session.',
    description: `dev sign-in as ${persona}`,
  };
}

export const BEARER = { authorization: 'Bearer {{sfsToken}}' };

/** SFS limits requests per client; a read that is asked to slow down is asked again for up to 20 seconds. */
export const READ_POLL = { timeout_ms: 20000, interval_ms: 1000 };

export const READ_ONLY_DATA: DataProfile = { profile: 'none (read-only)', data: 'Reads only; signs in as a published dev persona.', source: 'SFS dev personas (services/platform-api/routes_dev_login.go)' };
export const SANDBOX_DATA: DataProfile = { profile: 'synthetic', data: 'Empty or made-up requests sent only to a throwaway SFS API.', source: 'inline' };

export const SFS_TRIAGE = {
  flakinessNotes: 'SFS limits requests per client; reads are asked again for up to 20 seconds when SFS asks the caller to slow down.',
  knownWorkarounds: 'Check that the SFS stack runs with the dev environment setting (the dev personas exist only there) and that the environment points at it.',
  commonFailureCauses: 'The deployed SFS is older than the contract the case was generated from (redeploy SFS), the dev personas are switched off, or the stack is down.',
};

export const READS_BASELINE = { reason: 'reads-baseline' as const, detail: 'Reads what the SFS installation already holds; creates and changes nothing.' };

/** The Jira page of the story a case traces to: its first jira:GSFSE tag (tagsFor puts the story before the epic). */
export function jiraUrl(tags: string[]): string | undefined {
  const key = tags.find((t) => /^jira:GSFSE-\d+$/.test(t))?.slice(5);
  return key ? `https://gavriqlabsglobal.atlassian.net/browse/${key}` : undefined;
}

export function caseDefaults(c: Omit<CaseDef, 'owner' | 'flakinessNotes' | 'knownWorkarounds' | 'commonFailureCauses'> & Partial<CaseDef>): CaseDef {
  return { owner: 'SFS QA team', ...SFS_TRIAGE, linkedIssueUrl: jiraUrl(c.tags), ...c };
}

/** The viewport matrix of the GUI plan (2026-12-25 master plan, Global Constraints). */
export const SFS_VIEWPORTS = [
  { width: 360, height: 740, label: 'small phone' },
  { width: 390, height: 844, label: 'phone' },
  { width: 768, height: 1024, label: 'tablet, upright' },
  { width: 1024, height: 768, label: 'tablet, on its side' },
  { width: 1280, height: 800, label: 'small laptop' },
  { width: 1366, height: 768, label: 'laptop' },
  { width: 1440, height: 900, label: 'large laptop' },
  { width: 1920, height: 1080, label: 'desktop' },
  { width: 2560, height: 1440, label: 'wide desktop' },
  { width: 2880, height: 1620, label: '4K display at 133 percent scaling' },
  { width: 3840, height: 2160, label: '4K display' },
] as const;

/**
 * The computed width the shell may have at a window `width` wide to count as filling it: the window width, less at
 * most a 17 px vertical scroll bar. shortcut: a regular expression over the listed whole pixels, because the runner's
 * computed-style check matches a pattern; a layout-fill step in the Playwright runner (engine item F5) replaces it.
 */
export function sfsWidthPattern(width: number): string {
  const ok: number[] = [];
  for (let w = width - 17; w <= width; w++) ok.push(w);
  return `^(${ok.join('|')})(\\.\\d+)?px$`;
}
