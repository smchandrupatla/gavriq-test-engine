#!/usr/bin/env node
// Provision only the local test tenant. No access token or password belongs in the engine DB or Git.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from './gpw-stability.mjs';

const tenant = 'admin/tenants/tenant_default/';
const dir = 'secrets/gpw';
const secret = () => randomBytes(24).toString('base64url') + 'aZ9!';
const docker = (args,input) => execFileSync('docker',args,{encoding:'utf8',input,windowsHide:true,timeout:180000,maxBuffer:16<<20});
async function call(route, token, body, method=body?'POST':'GET', extra={}) {
  const response = await fetch((process.env.SB_LOCAL_API_URL||'http://127.0.0.1:8787').replace(/\/+$/,'')+'/api/v1/'+route, {
    method,redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{'content-type':'application/json',...(token ? {authorization:'Bearer '+token} : {}),...extra},
    body:body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw Error(route+' returned HTTP '+response.status);
  return response.json().catch(()=>({}));
}
async function login(username,password) {
  const session=await call('session/login',null,{username,password}).catch(e=>{throw Error(e.message+' (sign-in as '+username+')')});
  if (!session.token) throw Error('No session for '+username);
  return session;
}
const logout=token=>call('session/logout',token,{});
function save(file, record) {
  writeFileSync(file+'.new',JSON.stringify(record),{mode:0o600,flush:true});
  renameSync(file+'.new',file);
}
export function allocate(workers,previous={}) {
  const map={}, used=new Set();
  if (!workers.length || workers.length>60 || new Set(workers).size!==workers.length) throw Error('Invalid worker population');
  for (const worker of workers) {
    if (!/^worker-[0-9a-f]{12}$/.test(worker)) throw Error('Expected a Docker worker ID');
    const n=previous[worker];
    if (Number.isInteger(n) && n>=0 && n<60) {
      if (used.has(n)) throw Error('Duplicate slot in roster');
      used.add(n); map[worker]=n;
    }
  }
  let next=0;
  for (const worker of workers.sort()) if (map[worker]===undefined) {
    while (used.has(next)) next++;
    map[worker]=next; used.add(next);
  }
  return map;
}
export function inventory(count) {
  const workers=runningWorkers();
  if (workers.length!==count) throw Error('Expected '+count+' running worker containers, found '+workers.length);
  return workers;
}
/** The worker ids of every running local worker container, each checked for its memory-only identity storage. */
export function runningWorkers() {
  return runningWorkerStarts().map(w=>w.worker);
}
/** Each running worker's id with when its container last started (a restart empties its identity file). */
export function runningWorkerStarts() {
  const ids=docker(['ps','-q','--filter','label=com.docker.compose.project=gavriq-test-engine',
    '--filter','label=com.docker.compose.service=test-engine-worker']).trim().split(/\s+/).filter(Boolean);
  if (!ids.length) return [];
  const workers=JSON.parse(docker(['inspect',...ids]));
  return workers.map(c=>{
    if (!c.Config.Env.includes('GPW_DEDICATED_LOCAL=1') || !c.HostConfig.Tmpfs?.['/run/gpw'] ||
        !c.Id.startsWith(c.Config.Hostname)) throw Error('Missing isolated identity storage for '+c.Name);
    return {worker:'worker-'+c.Config.Hostname,startedAt:String(c.State?.StartedAt||'')};
  });
}
export async function checkProvisioning(count, canRaise=false) {
  if (!process.env.SB_ADMIN_PASS || !process.env.SB_POOL_PASSWORD) throw Error('Provisioning settings missing');
  const bootstrap=await login(process.env.SB_ADMIN_USER || 'admin',process.env.SB_ADMIN_PASS);
  if (bootstrap.mustChangePassword) throw Error('Provisioning account needs attention');
  const names=new Set((await call(tenant+'users',bootstrap.token)).data.map(u=>u.username));
  const cap=await call(tenant+'user-limit',bootstrap.token);
  const needed=Array.from({length:count},(_,i)=>['te-worker-user-'+i,'gpw-admin-'+i]).flat().filter(k=>!names.has(k)).length;
  if (cap.remaining<needed && !(canRaise && cap.maxUsers===200 && cap.used+needed<=240))
    throw Error('Need '+needed+' free test accounts, have '+cap.remaining);
}
export async function provision(count, raiseLimit=false) {
  const workers=inventory(count);
  const [snapshot]=sql(`select json_build_object('roster',coalesce(config->'worker_lanes','{}'),
    'busy',exists(select from executions e where e.environment_id=env.id and e.status in ('running','preparing','queued')),
    'online',(select json_agg(id) from workers where last_heartbeat>now()-interval '45 seconds' and status<>'draining'))
    from environments env where key='sand-bench-local'`);
  if (snapshot.busy || !workers.every(w=>snapshot.online?.includes(w))) throw Error('Wait for a quiet queue and all heartbeats');
  const roster=allocate(workers,snapshot.roster);
  if (!process.env.SB_ADMIN_PASS || !process.env.SB_POOL_PASSWORD) throw Error('Provisioning settings missing');
  const bootstrap=await login(process.env.SB_ADMIN_USER || 'admin',process.env.SB_ADMIN_PASS);
  if (bootstrap.mustChangePassword) throw Error('Provisioning account needs attention');
  const auth=bootstrap.token;
  mkdirSync(dir,{recursive:true,mode:0o700});
  const users=(await call(tenant+'users',auth)).data;
  const existing=new Set(users.map(u=>u.username));
  // A test that renames the user it is signed in as leaves that worker account under another name, and creating the
  // account again would fail because its email is taken. Give the account its worker name back instead.
  for (const wanted of Object.values(roster).flatMap(n=>['te-worker-user-'+n,'gpw-admin-'+n])) {
    if (existing.has(wanted)) continue;
    const renamed=users.find(u=>u.email===wanted+'@example.test');
    if (!renamed) continue;
    await call(tenant+'users/'+renamed.id,auth,{username:wanted},'PATCH',{'if-match':renamed.etag});
    console.log('Renamed',renamed.username,'back to',wanted);
    existing.delete(renamed.username); existing.add(wanted);
  }
  const roles=await call(tenant+'roles',auth);
  const role=(roles.data || roles.roles).find(r=>r.name==='Admin' && r.system===true);
  if (!role) throw Error('No system Admin role');
  const needed=Object.values(roster).flatMap(n=>['te-worker-user-'+n,'gpw-admin-'+n]).filter(n=>!existing.has(n)).length;
  const capacity=await call(tenant+'user-limit',auth);
  if (capacity.remaining<needed) {
    if (!raiseLimit || capacity.maxUsers!==200 || capacity.used+needed>240) throw Error('Need '+needed+' free test accounts, have '+capacity.remaining);
    const updated=await call(tenant+'user-limit',auth,{maxUsers:240},'PATCH');
    if (updated.maxUsers!==240) throw Error('Tenant limit change not confirmed');
  }
  async function ensure(name,admin) {
    const file=dir+'/'+name+'.json';
    const record=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;
    if (admin && existing.has(name) && !record) throw Error('Refusing to adopt unknown administrator '+name);
    let cred=record || {password:existing.has(name)?process.env.SB_POOL_PASSWORD:secret()};
    if (!existing.has(name)) {
      cred.initial=secret();
      save(file,cred);
      try {
        await call(tenant+'users',auth,{username:name,email:name+'@example.test',displayName:'Test worker '+name,
          password:cred.initial,securityQuestion:'Which automated test account is this?',securityAnswer:secret(),
          dateOfBirth:'1990-01-01',...(admin?{roleIds:[role.id]}:{})});
      } catch (error) {
        // Nothing was created, so the first password was never set: keep it out of the file, or a later run would sign in with it.
        delete cred.initial;
        save(file,cred);
        throw error;
      }
    }
    if (cred.initial) {
      const initial=await login(name,cred.initial);
      await call('session/change-password',initial.token,{currentPassword:cred.initial,newPassword:cred.password});
      delete cred.initial;
      save(file,cred);
    }
    if (admin) {
      // The create route ignores roleIds, so the role is granted afterwards (and repaired when an earlier run left the account without it).
      const mine=(await call(tenant+'users',auth)).data.find(x=>x.username===name);
      if (!mine) throw Error('Account missing after creation: '+name);
      if (!mine.roles?.some(r=>r.id===role.id)) await call(tenant+'users/'+mine.id,auth,{roleIds:[role.id]},'PATCH',{'if-match':mine.etag});
    }
    const session=await login(name,cred.password);
    try {
      if (session.mustChangePassword) throw Error('Password change outstanding for '+name);
      if (admin) await call(tenant+'user-limit',session.token);
    } finally { await logout(session.token); }
    save(file,cred);
    return cred.password;
  }
  const verified=[];
  for (const [worker,lane] of Object.entries(roster)) {
    const operator='te-worker-user-'+lane, admin='gpw-admin-'+lane;
    const password=await ensure(operator,false), adminPassword=await ensure(admin,true);
    const identity={worker,lane,operator,admin,password,adminPassword};
    docker(['exec','-i',worker.slice(7),'node','-e',
      "const fs=require('fs'),p='/run/gpw/identity.json';const b=fs.readFileSync(0);if(JSON.parse(b).worker!=='worker-'+process.env.HOSTNAME)process.exit(1);fs.writeFileSync(p+'.new',b,{mode:0o600});fs.renameSync(p+'.new',p)"],JSON.stringify(identity));
    verified.push({worker,lane,operator,admin});
    console.log('Verified',worker,operator,admin);
    await sleep(100);
  }
  const workerIds=inventory(count);
  if (!workerIds.every(id=>roster[id]!==undefined)) throw Error('Worker population changed during provisioning');
  const [saved]=sql(`update environments env set config=jsonb_set(config,'{worker_lanes}','${JSON.stringify(roster)}'::jsonb),
    updated_at=now() where key='sand-bench-local' and not exists(select from executions e
      where e.environment_id=env.id and e.status in ('running','preparing','queued')) returning config->'worker_lanes'`);
  if (!saved || !workers.every(w=>saved[w]===roster[w])) throw Error('Roster was not published');
  mkdirSync('.tmp/harness-evidence/gpw-ten',{recursive:true});
  save('.tmp/harness-evidence/gpw-ten/roster.json',{verified,at:new Date().toISOString()});
  console.log(verified.length+' unique operator and admin pairs active');
}

/** The identity a worker's two saved account records add up to, or null when either is missing, unfinished or has no password. */
export function identityFromRecords(worker, lane, operatorRecord, adminRecord) {
  for (const r of [operatorRecord, adminRecord]) if (!r || typeof r.password!=='string' || !r.password || r.initial) return null;
  return {worker,lane,operator:'te-worker-user-'+lane,admin:'gpw-admin-'+lane,password:operatorRecord.password,adminPassword:adminRecord.password};
}
const WRITE_IDENTITY="const fs=require('fs'),p='/run/gpw/identity.json';const b=fs.readFileSync(0);if(JSON.parse(b).worker!=='worker-'+process.env.HOSTNAME)process.exit(1);fs.writeFileSync(p+'.new',b,{mode:0o600});fs.renameSync(p+'.new',p)";
/**
 * Puts each worker's saved identity back in its memory-only file. Restarting a worker empties /run/gpw, and a worker
 * without its identity takes no work. Unlike the full provisioning this changes no account, role or roster, signs in to
 * nothing and does not need a quiet queue; it only copies what an earlier provisioning saved. No password is logged.
 */
export async function restoreIdentities(count) {
  const workers=inventory(count);
  const [snapshot]=sql(`select json_build_object('roster',coalesce(config->'worker_lanes','{}')) from environments where key='sand-bench-local'`);
  const read=name=>existsSync(dir+'/'+name+'.json')?JSON.parse(readFileSync(dir+'/'+name+'.json','utf8')):null;
  const restored=[], skipped=[], failed=[];
  for (const worker of workers) {
    const lane=snapshot.roster?.[worker];
    const identity=Number.isInteger(lane)?identityFromRecords(worker,lane,read('te-worker-user-'+lane),read('gpw-admin-'+lane)):null;
    if (!identity) { skipped.push(worker); continue; }
    try { docker(['exec','-i',worker.slice(7),'node','-e',WRITE_IDENTITY],JSON.stringify(identity)); restored.push(worker); }
    catch { failed.push(worker); }
  }
  console.log('Restored '+restored.length+' worker identities'+(skipped.length?'; no saved identity for '+skipped.join(', ')+' (run the full provisioning in a quiet queue)':'')+(failed.length?'; could not reach '+failed.join(', ')+' (run this again)':''));
  return {restored,skipped,failed};
}

/**
 * The lane each running worker should hold: a worker still in the roster keeps its lane, a new worker (a recreated
 * container has a new id) gets the lowest lane no running worker holds, and workers that are gone leave the roster.
 */
export function relane(workers, roster={}) {
  const kept=Object.fromEntries(Object.entries(roster||{}).filter(([w])=>workers.includes(w)));
  return allocate([...workers],kept);
}

function hasIdentity(worker) {
  try { docker(['exec',worker.slice(7),'test','-s','/run/gpw/identity.json']); return true; } catch { return false; }
}

/**
 * Keeps every local worker able to take work: every `intervalMs` it gives recreated workers a free lane, and puts the
 * saved identity back into any worker whose memory-only file is empty (after a restart or a recreate). A worker without
 * its identity takes no work at all, and until now only someone running --restore-identities by hand fixed that: on
 * 2026-12-25 all 20 workers sat idle for five hours behind a queue of 1,100 cases. Changes no account and signs in to
 * nothing; passwords travel only over stdin into the worker, never to the log.
 */
export async function keepIdentities({intervalMs=30000,once=false,log=console.log}={}) {
  const read=name=>existsSync(dir+'/'+name+'.json')?JSON.parse(readFileSync(dir+'/'+name+'.json','utf8')):null;
  // A worker seen with its identity is not looked inside again until its container starts again: Docker is slow under load.
  const confirmed=new Map();
  for (;;) {
    try {
      const starts=runningWorkerStarts();
      const workers=starts.map(w=>w.worker);
      if (workers.length) {
        const [snapshot]=sql(`select json_build_object('roster',coalesce(config->'worker_lanes','{}')) from environments where key='sand-bench-local'`);
        const roster=snapshot?.roster||{};
        const next=relane(workers,roster);
        const moved=workers.filter(w=>roster[w]!==next[w]);
        const stale=Object.keys(roster).filter(w=>!workers.includes(w));
        if (moved.length || stale.length) {
          // Every key is a checked worker id and every value an integer, so the literal is safe to inline.
          const [saved]=sql(`update environments set config=jsonb_set(config,'{worker_lanes}','${JSON.stringify(next)}'::jsonb), updated_at=now()
            where key='sand-bench-local' returning config->'worker_lanes'`);
          if (!saved || !workers.every(w=>saved[w]===next[w])) throw Error('the roster was not saved');
          log(`[keep-identities] roster: ${moved.length} worker(s) given a lane, ${stale.length} gone worker(s) removed`);
        }
        const restored=[], noRecord=[], failed=[];
        for (const {worker,startedAt} of starts) {
          if (confirmed.get(worker)===startedAt) continue;
          if (hasIdentity(worker)) { confirmed.set(worker,startedAt); continue; }
          const lane=next[worker];
          const identity=identityFromRecords(worker,lane,read('te-worker-user-'+lane),read('gpw-admin-'+lane));
          if (!identity) { noRecord.push(worker+' (lane '+lane+')'); continue; }
          try { docker(['exec','-i',worker.slice(7),'node','-e',WRITE_IDENTITY],JSON.stringify(identity)); restored.push(worker); confirmed.set(worker,startedAt); }
          catch { failed.push(worker); }
        }
        if (restored.length || noRecord.length || failed.length)
          log(`[keep-identities] ${new Date().toISOString()} restored ${restored.length}`+
            (noRecord.length?`; no saved accounts for ${noRecord.join(', ')} (run the full provisioning in a quiet queue)`:'')+
            (failed.length?`; could not reach ${failed.join(', ')} (tried again next round)`:''));
      }
    } catch (e) { log(`[keep-identities] ${new Date().toISOString()} ${e.message}`); }
    if (once) return;
    await sleep(intervalMs);
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--keep-identities')) await keepIdentities({once:process.argv.includes('--once')});
  else if (process.argv.includes('--restore-identities')) await restoreIdentities(Number(process.env.WORKER_REPLICAS||40));
  else await provision(Number(process.env.WORKER_REPLICAS||40),process.argv.includes('--raise-limit-to-240'));
}
