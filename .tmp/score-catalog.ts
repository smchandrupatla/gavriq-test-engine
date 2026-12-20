import { catalogCaseSourceKeys, findCaseSource } from '/app/apps/api/src/routes/catalog-source.ts';
import { scoreSource, GOOD_ENOUGH } from '/app/apps/api/src/catalog/quality-score.ts';
const keys = catalogCaseSourceKeys();
const buckets: Record<string, number> = {}, focus: Record<string, number> = {}; let n = 0, none = 0, below = 0; const lowest: any[] = [];
for (const k of keys) {
  const src: any = findCaseSource(k); if (!src) { none++; continue; }
  if (src.generated_from) continue;
  n++; const c = scoreSource(src.text); const b = c.score >= 90 ? '90+' : c.score >= 70 ? '70-89' : c.score >= 50 ? '50-69' : '<50';
  buckets[b] = (buckets[b] || 0) + 1; if (c.score < GOOD_ENOUGH) { below++; focus[c.focus!] = (focus[c.focus!] || 0) + 1; }
  lowest.push([c.score, k, c.focus, c.reasons.join('; ').slice(0, 90)]);
}
lowest.sort((a, b) => a[0] - b[0]);
console.log(JSON.stringify({ keys: keys.length, scored: n, noSource: none, buckets, below90: below, focus }));
console.log(lowest.slice(0, 8).map((x) => x.join(' | ')).join('\n'));
const mid = lowest.filter((x) => x[0] >= 70 && x[0] < 90); console.log('--- sample 70-89'); console.log(mid.filter((_, i) => i % Math.max(1, Math.floor(mid.length / 6)) === 0).slice(0, 6).map((x) => x.join(' | ')).join('\n'));
