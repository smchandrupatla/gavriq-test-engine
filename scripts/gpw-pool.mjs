#!/usr/bin/env node
// Local supervisor. Worker replacements are admitted only after enrollment.
// Use node scripts/gpw-pool.mjs --workers 40 from the checkout.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync,existsSync,readFileSync,writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from './gpw-stability.mjs';
import { inventory, provision, checkProvisioning, restoreIdentities } from './gpw-accounts.mjs';

const dir='.tmp/harness-evidence/gpw-ten/';
mkdirSync(dir,{recursive:true});
const flags=process.argv.slice(2);
const readConfig=()=>parseEnv(readFileSync('.env','utf8'));
const size=Number(flags.includes('--workers')?flags[flags.indexOf('--workers')+1]:readConfig().WORKER_REPLICAS||40);
if (!Number.isInteger(size) || size<1 || size>60) throw Error('Expected 1..60 workers');
const lock=createServer(s=>s.destroy());
await new Promise((resolve,reject)=>lock.once('error',reject).listen(18795,'127.0.0.1',resolve));
const stop=()=>existsSync(dir+'STOP');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:600000,windowsHide:true,maxBuffer:16<<20});
const compose=(...args)=>docker('compose','-f','compose.yaml','-f','compose.gpw-pool.yaml','--profile','workers',...args);
const status=(phase,detail={})=>{
  const line=JSON.stringify({at:new Date().toISOString(),pid:process.pid,phase,target:size,...detail});
  writeFileSync(dir+'pool.json',line+'\n');
  console.log(line);
};
const busy=()=>sql("select to_json(count(*)) from executions where status in ('queued','preparing','running')")[0];
const wait=async (ms)=>{await sleep(ms);if(stop()) throw Error('Drain requested');};
let previous=flags.includes('--wait-for-refresh')?readConfig().SB_ADMIN_PASS:undefined;
let lastError='', refreshed=0;
function report() {
  if (Date.now()-refreshed<45000) return;
  refreshed=Date.now();
  const child=spawn(process.execPath,['scripts/gpw-progress.mjs'],{windowsHide:true,stdio:'ignore'});
  child.unref();
}
async function deploy() {
  const active=busy();
  if (active) {status('draining existing executions',{active});return false;}
  const images=JSON.parse(docker('image','inspect','gavriq-test-engine:local','gavriq-test-engine-worker:local'));
  const rev=images[0]?.Config.Labels?.['gavriq.roster.revision'];
  if (!rev || images[1]?.Config.Labels?.['gavriq.roster.revision']!==rev) throw Error('Waiting for matching built images');
  const current=docker('ps','-q','--filter','label=com.docker.compose.project=gavriq-test-engine','--filter','label=com.docker.compose.service=test-engine-worker').trim().split(/\s+/).filter(Boolean);
  if (current.length>size) throw Error('Refusing implicit scale-down');
  status('deploying',{rev});
  compose('up','-d','--no-deps','--no-build','--wait','--wait-timeout','240','test-engine');
  compose('up','-d','--no-deps','--no-build','--scale','test-engine-worker='+size,'test-engine-worker');
  for (let i=0;i<60;i++) {
    await wait(5000);
    const hosts=inventory(size);
    const online=sql("select to_json(id) from workers where last_heartbeat>now()-interval '45 seconds' and status<>'draining'");
    if (hosts.every(id=>online.includes(id))) {
      const r=await fetch('http://127.0.0.1:8797/health',{signal:AbortSignal.timeout(10000)});
      if (r.ok) return true;
    }
  }
  throw Error('Waiting for worker enrollment');
}
try {
  let ready=false;
  // Workers that were restarted (a reboot, a Docker restart) have an empty identity file and take no Sand Bench work. The
  // loop below enrolls them only in a quiet queue, and with work queued for them the queue never gets quiet, so put the
  // identities they already own back first. Nothing is created or changed; workers that never had one are left to the loop.
  try { status('restoring worker identities',{...(await restoreIdentities(size))}); }
  catch (err) { status('identities not restored',{reason:String(err.message).split('\n')[0].slice(0,180)}); }
  while (!stop()) {
    report();
    try {
      const cfg=readConfig();
      if (!cfg.SB_ADMIN_PASS || cfg.SB_ADMIN_PASS===previous) {
        status('waiting for provisioning credentials',{reason:lastError||'Local provisioning login needs a refresh'});
        await wait(20000); continue;
      }
      const active=busy();
      if (active) {status('draining existing executions',{active}); await wait(20000); continue;}
      Object.assign(process.env,{SB_ADMIN_PASS:cfg.SB_ADMIN_PASS,SB_ADMIN_USER:cfg.SB_ADMIN_USER||'admin',SB_POOL_PASSWORD:cfg.SB_POOL_PASSWORD||''});
      try {
        if (!ready) {
          try {await checkProvisioning(size,flags.includes('--raise-limit-to-240'));}
          catch (error) {
            if (error.message === 'session/login returned HTTP 401') previous=cfg.SB_ADMIN_PASS;
            throw error;
          }
          ready=await deploy();
          if (!ready) {await wait(20000);continue;}
        }
        if (stop()) break;
        status('verifying individual operator and admin accounts');
        previous=cfg.SB_ADMIN_PASS;
        await provision(size,flags.includes('--raise-limit-to-240'));
      }
      finally {delete process.env.SB_ADMIN_PASS;delete process.env.SB_POOL_PASSWORD;}
      if (stop()) break;
      status('running',{enrolled:size});
      const runner=spawn(process.execPath,['scripts/gpw-stability.mjs'],{
        env:{...process.env,WORKER_REPLICAS:String(size)},stdio:'inherit',windowsHide:true,
      });
      const timer=setInterval(report,60000);
      const exit=await new Promise(resolve=>runner.once('exit',resolve));
      clearInterval(timer);
      status(stop()?'drained':exit===0?'verified':'controller stopped',{exit});
      break;
    } catch(err) {
      if (stop()) break;
      lastError=err.message.split('\n')[0].slice(0,180);
      status('blocked',{reason:lastError});
      await sleep(30000);
    }
  }
} finally {lock.close();}
