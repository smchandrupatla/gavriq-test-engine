#!/usr/bin/env node
// Run from the engine checkout. The database and execution queue are authoritative on restart.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { repairFor, commitVerified } from './gpw-repairs.mjs';

const dir = '.tmp/harness-evidence/gpw-ten';
const db = 'gavriq-test-engine-sit-console-db-1';
const api = 'http://127.0.0.1:8797/api/v1/';
const soak = 'SB-END-DBVIEWER-TABLES-SOAK';
const benchmark = 'SB-PERF-DBVIEWER-TABLES';
const campaign = 'gpw-ten-v1';
const env = "(select id from environments where key='sand-bench-local')";

export function streak(history) {
  let n = 0;
  for (const verdict of history.slice(0, 10)) {
    if (verdict !== 'passed') break;
    n++;
  }
  return n;
}

export function limits(target, online, availableMB, loadPerCpu = 0) {
  const workers = Math.min(target, online);
  // Include a small buffer so a free worker can claim again before the next poll.
  const total = availableMB < 1536 ? 0 : Math.min(workers + Math.ceil(workers / 2), Math.floor(availableMB / 100));
  // Heavy browser contention can look like a product timeout. Drain work
  // under severe pressure and keep the independent review queue available.
  const pressure = loadPerCpu >= 6 ? 0 : loadPerCpu >= 3 ? 0.25 : loadPerCpu >= 2 ? 0.5 : 1;
  return { total:Math.floor(total*pressure), sit: 1, performance: loadPerCpu>=2 ? 0 : 1,
    browser: Math.min(workers, Math.max(0, Math.floor((availableMB - 1800) / 950)), Math.floor(8*pressure)) };
}

export function choose(rows, caps) {
  const result = [], taken = new Set(), used = {};
  function reserve(r) {
    taken.add(r.key);
    used[r.kind] = (used[r.kind] || 0) + 1;
  }
  for (const r of rows) if (r.active) reserve(r);
  for (const r of rows) {
    if (taken.size >= caps.total) break;
    if (taken.has(r.key) || r.hold || r.streak >= 10 || (used[r.kind] || 0) >= (caps[r.kind] ?? Infinity)) continue;
    result.push(r);
    reserve(r);
  }
  return result;
}

function docker(args, input, compressed=false) {
  return execFileSync('docker', ['exec','-i',db,...args], {
    encoding: compressed ? undefined : 'utf8', input, windowsHide: true, timeout: 90000, maxBuffer: 64 * 1024 ** 2,
  });
}
export function sql(query) {
  // Compress the full catalogue snapshot inside the DB container. Every SQL
  // argument is constant. Send the query over stdin and propagate psql errors.
  const compressed = query===historySQL;
  const args = compressed
    ? ['sh','-c','set -o pipefail; psql -qXAt -v ON_ERROR_STOP=1 -U sitconsole -d sitconsole | gzip -1']
    : ['psql','-qXAt','-v','ON_ERROR_STOP=1','-U','sitconsole','-d','sitconsole'];
  const result = docker(args,
    'SET search_path=test_engine,public; SET statement_timeout=45000; SET jit=off;\n' + query + ';\n',compressed);
  const data = compressed ? gunzipSync(result).toString('utf8') : result;
  return data.trim().split(/\r?\n/).filter(Boolean).map(s => JSON.parse(s));
}

// Count each assigned execution once. Missing reports, cancellations after starting,
// or skipped steps cannot supply a pass. Revisions start a new history.
export const historySQL = `
WITH cases AS MATERIALIZED (
  SELECT c.id,c.key,c.version,c.updated_at,
    CASE WHEN c.script LIKE 'sit/cases/%' OR c.script LIKE '%.sit.ts%' THEN 'sit'
         WHEN c.execution_method IN ('playwright','selenium','e2e') THEN 'browser'
         WHEN c.execution_method='performance' THEN 'performance'
         ELSE 'http' END AS kind
  FROM test_cases c JOIN applications a ON a.id=c.application_id
  WHERE a.key='sand-bench' AND c.lifecycle NOT IN ('archived','deprecated')
    AND c.automation_status IN ('automated','partially_automated')
    AND c.suspended_at IS NULL AND c.false_positive_at IS NULL
), assignments AS MATERIALIZED (
  SELECT ids.cid, e.id, e.started_at, e.finished_at, e.status, e.worker_id,
    e.metadata->>'run_group' AS run, e.metadata->>'stability_campaign' AS campaign
  FROM executions e CROSS JOIN LATERAL (SELECT DISTINCT unnest(e.test_case_ids) AS cid) ids
  WHERE e.environment_id=${env}
    AND (e.started_at IS NOT NULL OR e.status IN ('queued','running','preparing'))
), ranked AS (
  SELECT a.*,c.key, row_number() OVER (PARTITION BY cid ORDER BY a.finished_at DESC,a.id DESC) AS n
  FROM assignments a JOIN cases c ON c.id=a.cid
  WHERE a.started_at >= c.updated_at AND a.finished_at IS NOT NULL
), recent AS (
  SELECT a.cid,a.id,a.n,a.run,a.campaign,a.worker_id,a.finished_at,
    CASE WHEN a.status='cancelled' THEN 'cancelled'
         WHEN count(r.id)<>1 THEN 'missing'
         WHEN min(r.status::text)='passed' AND min(r.verdict::text) IS DISTINCT FROM 'pass' THEN 'inconclusive'
         ELSE min(r.status::text) END AS outcome,
    min(r.message) FILTER (WHERE a.n=1 AND a.key='${soak}') AS msg,
    (min((r.metrics - 'timeseries')::text) FILTER (WHERE a.n=1 AND a.key='${soak}'))::jsonb AS metrics
  FROM ranked a
  LEFT JOIN execution_results r ON r.execution_id=a.id AND r.test_case_id=a.cid
  WHERE a.n<=10 GROUP BY a.cid,a.id,a.n,a.run,a.campaign,a.worker_id,a.finished_at,a.status
), history AS (
  SELECT cid,array_agg(outcome ORDER BY n) AS outcomes,array_agg(id ORDER BY n) AS ids,
    count(*) FILTER (WHERE campaign='${campaign}' AND outcome<>'passed') AS failures
  FROM recent GROUP BY cid
)
SELECT json_build_object('key',c.key,'kind',c.kind,'version',c.version,'updated',c.updated_at,
  'history',h.outcomes,'ids',h.ids,'failures',h.failures,'run',r.run,'worker',r.worker_id,'campaign',r.campaign,
  'message',r.msg,'metrics',r.metrics,'at',r.finished_at,'active',b.cid IS NOT NULL)
FROM cases c LEFT JOIN history h ON h.cid=c.id LEFT JOIN recent r ON r.cid=c.id AND r.n=1
LEFT JOIN (SELECT DISTINCT cid FROM assignments WHERE status IN ('queued','running','preparing')) b ON b.cid=c.id`;

export function prepare(rows, holds, now = Date.now()) {
  for (const r of rows) {
    r.streak = streak(r.history || []);
    r.status = r.history?.[0];
    const failed = r.status && r.status !== 'passed';
    const cooldown = r.failures >= 3 ? 3600000 : r.failures === 2 ? 300000 : 20000;
    r.hold = (holds[r.key]?.updated === r.updated && holds[r.key].until > now) ||
      !!(failed && r.campaign === campaign && now - Date.parse(r.at) < cooldown);
    // Finish streaks and prioritize first reproduction of known failures. Rotate ties.
    r.rank = (r.key === soak ? 100 : r.key === benchmark ? 90 :
      r.streak ? 20 + r.streak : failed && r.campaign !== campaign ? 15 : r.campaign === campaign ? 0 : 5);
  }
  return rows.sort((a,b) => b.rank - a.rank || (a.at || '').localeCompare(b.at || '') || a.key.localeCompare(b.key));
}
const statsSQL = `
SELECT json_build_object(
  'online',(SELECT count(*) FROM workers WHERE last_heartbeat>now()-interval '45 seconds' AND status<>'draining'),
  'enrolled',(SELECT count(DISTINCT slot.value) FROM environments env
     CROSS JOIN LATERAL jsonb_each_text(coalesce(env.config->'worker_lanes','{}')) slot
     JOIN workers w ON w.id=slot.key WHERE env.key='sand-bench-local'
       AND w.last_heartbeat>now()-interval '60 seconds' AND w.status<>'draining'),
  'queued',count(*) FILTER (WHERE status='queued'),
  'running',count(*) FILTER (WHERE status IN ('preparing','running')),
  'participants',count(DISTINCT worker_id),
  'executions',count(*),
  'passed',count(*) FILTER (WHERE status='passed'),
  'failed',count(*) FILTER (WHERE status IN ('failed','error','timed_out')),
  'workers',array_agg(DISTINCT worker_id) FILTER(WHERE worker_id IS NOT NULL))
FROM executions WHERE environment_id=${env} AND metadata->>'stability_campaign'='${campaign}'`;

function save(name, value) {
  const path = dir + '/' + name + '.json';
  writeFileSync(path + '.new', JSON.stringify(value,null,2));
  renameSync(path + '.new', path);
}
function event(type, data) {
  const line = JSON.stringify({ at: new Date().toISOString(), type, ...data });
  appendFileSync(dir + '/events.jsonl', line + '\n');
  console.log(line);
}
async function submit(rows, workers, holds) {
  if (!rows.length || existsSync(dir + '/STOP')) return;
  const keys = rows.map(r=>r.key);
  const res = await fetch(api+'runs', {
    method:'POST', signal:AbortSignal.timeout(90000),
    headers:{'content-type':'application/json'},
    body: JSON.stringify({ application:'sand-bench',environment:'sand-bench-local',
      requested_workers: Math.min(workers, rows.length),scope:{case_keys:keys},
      requested_by:'gpw-stability',trigger_source:'gpw-stability',
      metadata:{stability_campaign:campaign} }),
  });
  const j = await res.json();
  const data = j.data;
  if (!res.ok && !(res.status === 422 && data?.excluded?.length)) throw Error('run submission HTTP '+res.status);
  for (const item of data.excluded || []) {
    const row = rows.find(r=>r.key === item.case_key);
    if (row) holds[row.key] = {updated:row.updated,until:Date.now()+3600000,reason:item.reason};
  }
  event('dispatch',{run:data.run_id,keys,accepted:data.total_cases,excluded:data.excluded,shards:data.executions?.length});
}

async function main() {
  const statusOnly = process.argv.includes('--status');
  const target = Number(process.env.WORKER_REPLICAS || 40);
  if (!Number.isInteger(target) || target<1 || target>60) throw Error('WORKER_REPLICAS must be 1..60');
  mkdirSync(dir, {recursive:true});
  // Only one producer and one Git writer. A process exit releases this lock.
  const lock = createServer(socket => socket.destroy());
  if (!statusOnly) await new Promise((resolve,reject)=>lock.once('error',reject).listen(18796,'127.0.0.1',resolve));
  try {
    const holds = existsSync(dir+'/holds.json') ? JSON.parse(readFileSync(dir+'/holds.json','utf8')) : {};
    let peak = 0;
    for (;;) {
      if (!statusOnly && existsSync(dir+'/STOP')) break;
      try {
        const [pool] = sql(statsSQL);
        const resources=docker(['cat','/proc/loadavg','/proc/meminfo','/proc/stat']);
        const mb = Math.floor(Number(resources.match(/MemAvailable:\s+(\d+)/)[1])/1024);
        const loadPerCpu = parseFloat(resources) / Math.max(1,resources.match(/^cpu\d+ /gm)?.length || 1);
        const caps = limits(target,Math.min(pool.enrolled,pool.online),mb,loadPerCpu);
        const rows = prepare(sql(historySQL),holds).filter(r =>
          !process.argv.includes('--viewer-only') || [soak,benchmark].includes(r.key));
        const stable = rows.filter(r=>r.streak===10);
        const blocked = rows.filter(r=>r.hold && !r.active);
        peak = Math.max(peak,pool.running);
        const summary = {at:new Date().toISOString(),pid:process.pid,...pool,peak,availableMB:mb,loadPerCpu,caps,
          eligible:rows.length,stable:stable.length,waiting:blocked.length,
          viewer:rows.filter(r=>[soak,benchmark].includes(r.key)).map(({key,version,run,worker,history,streak,active})=>
            ({key,version,run,worker,history,streak,active}))};
        if (statusOnly) { console.log(JSON.stringify(summary,null,2)); break; }
        save('status',summary);
        if (!pool.enrolled) {
          if (process.argv.includes('--once')) throw Error('No dedicated worker accounts enrolled');
          await sleep(15000);
          continue;
        }
        save('investigate',blocked.map(({key,version,run,worker,status,failures,updated})=>
          ({key,version,run,worker,status,failures,reason:holds[key]?.updated===updated?holds[key].reason:'recheck after cooldown'})));
        let changed = false, writerBlocked = false;
        for (const row of rows) {
          if (row.active) continue;
          try {
            const action = commitVerified(row,sql) ||
              (row.campaign === campaign && row.status === 'failed' && repairFor(row,sql));
            if (action) {
              event(action.type,action);
              if (action.type==='repaired') changed=true;
              if (action.type==='blocked') {
                writerBlocked=true;
                holds[row.key]={updated:row.updated,until:Date.now()+3600000,reason:action.reason};
              }
            }
          } catch (err) {
            writerBlocked=true;
            holds[row.key]={updated:row.updated,until:Date.now()+60000,reason:'repair writer unavailable'};
            event('repair-error',{key:row.key,reason:err.message.split('\n')[0].slice(0,120)});
          }
        }
        save('holds',holds);
        if (changed) continue; // read the new version before admitting another execution
        if (rows.length && stable.length===rows.length && !writerBlocked && !rows.some(r=>r.active)) {
          event('stable',{count:stable.length}); break;
        }
        for (const row of rows) if (holds[row.key]?.updated === row.updated && holds[row.key].until > Date.now()) row.hold=true;
        const selected = choose(rows,caps);
        // Keep SIT and load checks outside ordinary shard groups. Avoid replaying a
        // partially accepted request by always reconciling from the DB on the next tick.
        const groups = [selected.filter(r=>r.kind==='performance'),selected.filter(r=>r.kind==='sit'),
          selected.filter(r=>!['performance','sit'].includes(r.kind))];
        for (const group of groups) {
          for (let i=0;i<group.length;i+=target) await submit(group.slice(i,i+target),Math.min(target,pool.online),holds);
        }
        save('holds',holds);
        if (process.argv.includes('--once')) break;
        await sleep(selected.length ? 1500 : 5000);
      } catch (err) {
        if (statusOnly || process.argv.includes('--once')) throw err;
        event('deferred',{reason:err.message.split('\n')[0].slice(0,180)});
        await sleep(15000);
      }
    }
  } finally { lock.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
