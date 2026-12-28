/**
 * What a worker must be able to do for a case, by the case's execution method. The names are the ones workers declare
 * (apps/worker/src/worker.ts CAPABILITIES). A method nobody lists is taken by any worker, as before.
 */
const CAPABILITIES_OF_METHOD: Record<string, string[]> = {
  http: ['http', 'rest', 'api'], rest: ['http', 'rest', 'api'], api: ['http', 'rest', 'api'],
  performance: ['performance', 'load'], load: ['performance', 'load'], k6: ['performance', 'load'],
  endurance: ['performance', 'load'], soak: ['performance', 'load'],
  playwright: ['playwright'], selenium: ['selenium'], ui: ['selenium'], e2e: ['e2e'],
};

/**
 * SQL that is true when the worker may take execution `alias`: it declared nothing, or for every case it has the capability,
 * or no other live worker has it either (then the case is taken and recorded as skipped with the reason, instead of waiting
 * for ever). SIT files are matched by the claim's own "sit" rule. `declared` is a text[] parameter, `worker` the worker id.
 */
export function capabilitySql(alias: string, declared: string, worker: string): string {
  const needs = Object.entries(CAPABILITIES_OF_METHOD)
    .map(([method, any]) => `('${method}', ARRAY[${any.map((c) => `'${c}'`).join(',')}])`).join(', ');
  return `(cardinality(${declared}::text[]) = 0 OR NOT EXISTS (
    SELECT 1 FROM test_cases ctc JOIN (VALUES ${needs}) AS need(method, any_of) ON need.method = lower(ctc.execution_method)
     WHERE ctc.id = ANY(${alias}.test_case_ids)
       AND NOT (COALESCE(ctc.script, '') LIKE 'sit/cases/%' OR COALESCE(ctc.script, '') LIKE '%.sit.ts%')
       AND NOT (need.any_of && ${declared}::text[])
       AND EXISTS (SELECT 1 FROM workers cw WHERE cw.id <> ${worker} AND cw.status <> 'draining'
                    AND cw.last_heartbeat > now() - interval '60 seconds' AND cw.capabilities ?| need.any_of)))`;
}
