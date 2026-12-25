/**
 * Fixed dev / holdout split and the balanced sample one loop round scores. The loop decides only on dev; holdout is
 * scored at the baseline and on the final kept prompt.
 */
import { createHash } from 'node:crypto';
import type { Label } from './labels.js';

export type Split = 'dev' | 'holdout';

const hash = (id: string) => createHash('sha256').update(id).digest();

/** 70% dev, 30% holdout, by the first byte of sha256(id). */
export function splitOf(id: string): Split {
  return hash(id)[0]! % 10 < 7 ? 'dev' : 'holdout';
}

/** n cases of one split, round-robin across label/focus groups, each group in hash order: the same list every time. */
export function sample<T extends { id: string; label: Label; focus: string }>(cases: T[], split: Split, n: number): T[] {
  const groups = new Map<string, T[]>();
  for (const c of cases) {
    if (splitOf(c.id) !== split) continue;
    const k = `${c.label}/${c.focus}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const queues = [...groups.keys()].sort().map((k) =>
    groups.get(k)!.slice().sort((a, b) => Buffer.compare(hash(a.id), hash(b.id))));
  const out: T[] = [];
  for (let i = 0; out.length < n && queues.some((q) => i < q.length); i++)
    for (const q of queues) if (i < q.length && out.length < n) out.push(q[i]!);
  return out;
}
