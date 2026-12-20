const { edit } = require('./edit.cjs');
edit('scripts/gpw-accounts.mjs', [[
`if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  await provision(Number(process.env.WORKER_REPLICAS||40),process.argv.includes('--raise-limit-to-240'));
}`,
`/** The identity a worker's two saved account records add up to, or null when either is missing, unfinished or has no password. */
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
  const [snapshot]=sql(\`select json_build_object('roster',coalesce(config->'worker_lanes','{}')) from environments where key='sand-bench-local'\`);
  const read=name=>existsSync(dir+'/'+name+'.json')?JSON.parse(readFileSync(dir+'/'+name+'.json','utf8')):null;
  const restored=[], skipped=[];
  for (const worker of workers) {
    const lane=snapshot.roster?.[worker];
    const identity=Number.isInteger(lane)?identityFromRecords(worker,lane,read('te-worker-user-'+lane),read('gpw-admin-'+lane)):null;
    if (!identity) { skipped.push(worker); continue; }
    docker(['exec','-i',worker.slice(7),'node','-e',WRITE_IDENTITY],JSON.stringify(identity));
    restored.push(worker);
  }
  console.log('Restored '+restored.length+' worker identities'+(skipped.length?'; no saved identity for '+skipped.join(', ')+' (run the full provisioning in a quiet queue)':''));
  return {restored,skipped};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--restore-identities')) await restoreIdentities(Number(process.env.WORKER_REPLICAS||40));
  else await provision(Number(process.env.WORKER_REPLICAS||40),process.argv.includes('--raise-limit-to-240'));
}`]]);
edit('tests/gpw-accounts.test.mjs', [[
"import { allocate } from '../scripts/gpw-accounts.mjs';",
"import { allocate, identityFromRecords } from '../scripts/gpw-accounts.mjs';"]]);
const fs=require('fs');
let t=fs.readFileSync('tests/gpw-accounts.test.mjs','utf8');
const nl=t.includes('\r\n')?'\r\n':'\n';
t=t.replace(/\s*$/,nl)+[
"test('a restarted worker gets its saved identity back, and only when both saved accounts are finished',()=>{",
"  const op={password:'o-secret'}, ad={password:'a-secret'};",
"  assert.deepEqual(identityFromRecords(workers[3],7,op,ad),{worker:workers[3],lane:7,operator:'te-worker-user-7',admin:'gpw-admin-7',password:'o-secret',adminPassword:'a-secret'});",
"  assert.equal(identityFromRecords(workers[3],7,null,ad),null);",
"  assert.equal(identityFromRecords(workers[3],7,op,{password:'x',initial:'first'}),null);",
"  assert.equal(identityFromRecords(workers[3],7,op,{}),null);",
"});",""].join(nl);
fs.writeFileSync('tests/gpw-accounts.test.mjs',t);
console.log('ok');
