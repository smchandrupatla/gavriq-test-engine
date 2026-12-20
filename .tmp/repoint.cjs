const fs=require('fs');
function patch(p, fn){let s=fs.readFileSync(p,'utf8');const crlf=s.includes('\r\n');s=s.replace(/\r\n/g,'\n');const o=s;s=fn(s);if(s===o)throw new Error('no change '+p);if(crlf)s=s.replace(/\n/g,'\r\n');fs.writeFileSync(p,s);}
// quality-loop
patch('scripts/quality-loop.mjs',(s)=>{
  s=s.replace("import { resolve } from 'node:path';\n","import { resolve } from 'node:path';\nimport { dockerRoomGb as roomGb } from './ops/reclaim-last.mjs';\n");
  s=s.replace(/const RECLAIM_LAST = resolve\(ROOT, '\.\.', 'sand-bench-enterprise'[^\n]*\n/,'');
  s=s.replace(/function dockerRoomGb\(\) \{\n[^\n]*\n\}\n/,"const dockerRoomGb = () => roomGb(ROOT);\n");
  return s;});
// regression-sweep
patch('scripts/regression-sweep.mjs',(s)=>{
  s=s.replace("import { fileURLToPath } from 'node:url';\n","import { fileURLToPath } from 'node:url';\nimport { dockerRoomGb } from './ops/reclaim-last.mjs';\n");
  s=s.replace(/const LAST = resolve\(ROOT, '\.\.', 'sand-bench-enterprise'[^\n]*\n/,'');
  s=s.replace(/    try \{ const r = JSON\.parse\(readFileSync\(LAST, 'utf8'\)\);[^\n]*\n/,"    room = dockerRoomGb(ROOT);\n");
  return s;});
// fix-case-loop
patch('scripts/fix-case-loop.mjs',(s)=>{
  s=s.replace("import { resolve } from 'node:path';\n","import { resolve } from 'node:path';\nimport { dockerRoomGb as roomGb } from './ops/reclaim-last.mjs';\n");
  s=s.replace("resolve(ROOT, '..', 'sand-bench-enterprise', 'scripts', 'ops', 'docker-reclaim.mjs')","resolve(ROOT, 'scripts', 'ops', 'docker-reclaim.mjs')");
  s=s.replace(/const RECLAIM_LAST = resolve\(RECLAIM_SCRIPT[^\n]*\n/,'');
  s=s.replace(/\/\*\* Free room inside Docker's disk file[^\n]*\nfunction dockerRoomGb\(\) \{\n[\s\S]*?\n\}\n/,"/** Free room inside Docker's disk file, in GB, from the newest reclaim run (this repo's or Sand Bench's); Infinity when unknown. */\nconst dockerRoomGb = () => roomGb(ROOT);\n");
  return s;});
