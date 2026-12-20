import { query } from '/app/apps/api/src/db/client.ts';
import { caseWeightSql, classifyCase, WEIGHT } from '/app/apps/api/src/capacity.ts';
const methods = ['http','performance','playwright','selenium',null,'other'];
const ests = [null,'Under 1m','1-5m','5-15m','15-60m','60m+'];
let bad = 0, n = 0;
for (const m of methods) for (const e of ests) {
  const { rows } = await query(`SELECT ${caseWeightSql('tc')} AS w FROM (SELECT $1::text AS execution_method, $2::text AS estimated_duration) tc`, [m, e]);
  const want = WEIGHT[classifyCase({ method: m, estimatedDuration: e })];
  n++; if (Number(rows[0].w) !== want) { bad++; console.log('MISMATCH', m, e, rows[0].w, want); }
}
console.log(`parity: ${n} combinations, ${bad} mismatches`);
process.exit(bad ? 1 : 0);
