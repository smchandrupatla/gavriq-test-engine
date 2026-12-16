/** A real disposable, editable repository. Never depend on production documents in CI. */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

export function gpwFixture(t:TestContext) {
  const root=mkdtempSync(join(tmpdir(),'gpw-policy-'));
  const old=process.env.GPW_PROFILE_FILE;
  t.after(()=>{
    if (old) process.env.GPW_PROFILE_FILE=old;
    else delete process.env.GPW_PROFILE_FILE;
    rmSync(root,{recursive:true,force:true});
  });
  const write=(file:string,text:string)=>writeFileSync(join(root,file),text);
  const documents=Object.fromEntries(['rules','playbook','charter','business','features','quality','regulations'].map(kind=>{
    write(kind+'.md','# '+kind+'\n\nUse synthetic data.\n## Payment review\nCheck payment totals.\n');
    return [kind,kind+'.md'];
  }));
  write('orders.ts','export function verifyPayment() { return "private body"; }');
  const cfg={root:'.',documents,code:['orders.ts'],checks:{rules:['Use synthetic data.']},
    actions:['brief','plan','run','review','research','model','propose','publish','diagnose','schedule'],
    guidance:['Use synthetic data.'],require_evidence:true,history_limit:12};
  const save=()=>write('profiles.json',JSON.stringify({gpw:cfg}));
  process.env.GPW_PROFILE_FILE=join(root,'profiles.json');
  save();
  return {write,save,cfg};
}
