/**
 * The Jira board, over Jira's own REST API with an account and token from this machine's environment (never the
 * repository): WORK_JIRA_URL, WORK_JIRA_EMAIL, WORK_JIRA_TOKEN. The account needs to browse the project, comment, edit
 * labels and move issues in it, and nothing else. Which issues may be taken is config/app-work.json's word, and the
 * engine checks it again. Code reads and writes Jira here; no model does. An issue is never moved to a done status.
 */
import type { WorkPolicy } from '../../api/src/app-work.js';

export interface Issue { key: string; title: string; type: string; priority: string; labels: string[]; description: string; url: string }
type JiraPolicy = NonNullable<WorkPolicy['jira']>;

/** Labels that take an issue out of a worker's hands; the Jira worker (apps/jira-worker) and the owner use them. */
const NOT_OURS = ['worker-parked', 'needs-owner', 'worker-done', 'worker-reviewed', 'needs-go-ahead'];

export function jqlFor(p: JiraPolicy): string {
  return [
    `project = "${p.project}"`, 'statusCategory = "To Do"', 'assignee is EMPTY',
    ...(p.label ? [`labels = "${p.label}"`] : []), `(labels is EMPTY OR labels not in (${NOT_OURS.map((l) => `"${l}"`).join(', ')}))`,
    `issuetype in (${p.types.map((t) => `"${t}"`).join(', ')})`,
  ].join(' AND ') + ' ORDER BY priority DESC, created ASC';
}

/** The words of an Atlassian document, one block to a line. */
export function plain(node: any): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  const inner = Array.isArray(node.content) ? node.content.map(plain).join('') : '';
  if (node.type === 'text') return String(node.text ?? '');
  if (node.type === 'hardBreak') return '\n';
  return ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'tableRow'].includes(node.type) ? inner + '\n' : inner;
}

const doc = (text: string) => ({ type: 'doc', version: 1, content: text.split('\n').filter(Boolean).map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })) });

export class Jira {
  constructor(private readonly url: string, private readonly auth: string) {
    const u = new URL(url);
    if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('WORK_JIRA_URL must start with https://');
  }

  static fromEnvironment(env: NodeJS.ProcessEnv = process.env): Jira | null {
    const { WORK_JIRA_URL: url, WORK_JIRA_EMAIL: email, WORK_JIRA_TOKEN: token } = env;
    return url && email && token ? new Jira(url.replace(/\/+$/, ''), 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64')) : null;
  }

  private async call(method: string, path: string, body?: unknown): Promise<any> {
    const res = await fetch(this.url + '/rest/api/3/' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: this.auth, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Jira answered ${res.status} to ${method} ${path.split('?')[0]}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  private read(raw: any): Issue {
    const f = raw.fields ?? {};
    return { key: raw.key, title: f.summary ?? '', type: f.issuetype?.name ?? '', priority: f.priority?.name ?? '', labels: f.labels ?? [],
      description: plain(f.description).trim(), url: `${this.url}/browse/${raw.key}` };
  }

  async open(p: JiraPolicy, max = 10): Promise<Issue[]> {
    const found = await this.call('POST', 'search/jql', { jql: jqlFor(p), maxResults: max, fields: ['summary', 'issuetype', 'priority', 'labels', 'description'] });
    return (found.issues ?? []).map((i: any) => this.read(i));
  }

  /** Still free, right before work starts: nobody took it, moved it or pulled the label since it was listed. */
  async stillFree(key: string, p: JiraPolicy): Promise<string | null> {
    const { fields: f } = await this.call('GET', `issue/${encodeURIComponent(key)}?fields=status,assignee,labels`);
    if (f.status?.statusCategory?.key !== 'new') return `${key} is already ${f.status?.name ?? 'under way'}.`;
    if (f.assignee) return `${key} was given to someone.`;
    if (p.label && !f.labels?.includes(p.label)) return `${key} no longer carries the label ${p.label}.`;
    const taken = NOT_OURS.find((l) => f.labels?.includes(l));
    return taken ? `${key} is labelled ${taken}.` : null;
  }

  async comment(key: string, text: string): Promise<void> {
    await this.call('POST', `issue/${encodeURIComponent(key)}/comment`, { body: doc(text) });
  }

  /** Move to a named status. False when the board offers no such step, or the step would close the issue. */
  async move(key: string, status: string): Promise<boolean> {
    const { transitions } = await this.call('GET', `issue/${encodeURIComponent(key)}/transitions`);
    const step = (transitions ?? []).find((t: any) => t.to?.name?.toLowerCase() === status.toLowerCase());
    if (!step || step.to.statusCategory?.key === 'done') return false;
    await this.call('POST', `issue/${encodeURIComponent(key)}/transitions`, { transition: { id: step.id } });
    return true;
  }

  async label(key: string, add: string): Promise<void> {
    await this.call('PUT', `issue/${encodeURIComponent(key)}`, { update: { labels: [{ add }] } });
  }
}
