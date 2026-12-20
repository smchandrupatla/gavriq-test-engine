import { catalogCaseSourceKeys, findCaseSource } from '/app/apps/api/src/routes/catalog-source.ts';
import { scoreSource } from '/app/apps/api/src/catalog/quality-score.ts';
let t = Date.now(); const keys = catalogCaseSourceKeys(); console.log('keys', keys.length, Date.now() - t, 'ms');
t = Date.now(); const srcs = keys.map((k) => findCaseSource(k)); console.log('findCaseSource x', keys.length, Date.now() - t, 'ms');
t = Date.now(); let worst = 0, wk = ''; for (let i = 0; i < keys.length; i++) { const s = srcs[i]; if (!s) continue; const a = Date.now(); scoreSource(s.text, {}, { thin: 3 }); const d = Date.now() - a; if (d > worst) { worst = d; wk = keys[i]!; } } console.log('score all', Date.now() - t, 'ms; slowest', wk, worst, 'ms');
t = Date.now(); for (const k of keys) findCaseSource(k); console.log('second findCaseSource pass', Date.now() - t, 'ms');
