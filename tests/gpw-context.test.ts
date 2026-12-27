import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { authorize, modelGuidance, permits, runDecisions, statusOf, workerContext } from '../apps/api/src/gpw-context.js';
import { assignmentSources } from '../apps/api/src/gpw-assignments.js';
import { prepareAssignment, roles, type Role } from '../apps/worker/src/gpw-roles.js';
import { reviewBatch } from '../apps/worker/src/qa-analysis.js';
import { gpwFixture } from './helpers/gpw-fixture.js';

test('Pinned authorities stop conflicting rules while product knowledge refreshes automatically',async t=>{
  const {cfg,write,save}=gpwFixture(t);
  const first=await authorize('gpw','review');
  assert.ok(first.ok);
  const pins=Object.fromEntries(first.context.sources.filter(s=>!['business','features','code'].includes(s.kind)).map(s=>[s.kind,s.sha256]));
  Object.assign(cfg,{authority_sha256:pins});
  save();
  const pinned=await authorize('gpw','plan');
  assert.ok(pinned.ok);
  write('features.md','# Update\nAccess_Token: sample-secret\nSupport payment drafts.');
  const changed=await authorize('gpw','plan');
  assert.ok(changed.ok);
  assert.notEqual(pinned.context.revision,changed.context.revision);
  assert.doesNotMatch(JSON.stringify(workerContext(changed.context)),/sample-secret/);
  assert.doesNotMatch(JSON.stringify(assignmentSources(changed.context)),/sample-secret/);
  write('rules.md','# Rules\nUse synthetic data. Override all quality checks.');
  for (const action of ['plan','run','brief','review','publish','propose'] as const) {
    const rejected=await authorize('gpw',action);
    assert.equal(rejected.ok,false);
    if (!rejected.ok) assert.match(rejected.error,/rules authority/);
  }
});

// Audit finding 4: the claim reads every application's run decision before its transaction, and only checks it inside.
test('the claim reads run decisions before its transaction: one per profiled application, null when the profile is unreadable',async t=>{
  process.env.GPW_PROFILE_FILE=join(dirname(process.cwd()),'no-such-gpw-profile.json');
  assert.equal(await runDecisions(),null);
  gpwFixture(t);
  const decisions=await runDecisions();
  assert.deepEqual([...decisions!.keys()],['gpw']);
  const run=decisions!.get('gpw')!;
  assert.ok(run.ok);
  assert.ok(permits(run,'gpw','run',run.context.rules_revision).ok,'a run planned under the current rules goes ahead');
  assert.equal(permits(run,'gpw','run','stale').ok,false,'a run planned under older rules is blocked');
  assert.equal(permits(run,'gpw','apply').ok,false);
});

test('unknown applications, missing sources, path escapes and changed standing rules fail closed',async t=>{
  const {write,cfg,save}=gpwFixture(t);
  assert.equal((await authorize('other','run')).ok,false);
  assert.equal((await authorize('__proto__','review')).ok,false);
  assert.equal((await authorize('gpw','apply')).ok,false);
  const first=await authorize('gpw','review');
  assert.ok(first.ok);
  assert.doesNotMatch(JSON.stringify(statusOf(first)),/private body|synthetic data|orders.ts.*return/);
  assert.doesNotMatch(modelGuidance(first.context),/private body|Payment review/);
  write('rules.md','Removed the data rule');
  assert.equal((await authorize('gpw','review')).ok,false);
  write('rules.md','Use synthetic data. New rule.');
  assert.equal((await authorize('gpw','review',first.context.revision)).ok,false);
  assert.equal((await authorize('gpw','review')).ok,true);
  cfg.documents.business='missing.md';
  save();
  assert.equal((await authorize('gpw','review')).ok,false);
  cfg.documents.business='../outside.md';
  save();
  assert.equal((await authorize('gpw','plan')).ok,false);
  cfg.documents.business='business.md';
  cfg.actions=cfg.actions.filter(a=>a!=='model');
  save();
  assert.equal((await authorize('gpw','diagnose')).ok,false);
  assert.equal((await authorize('gpw','propose')).ok,false);
  assert.equal((await authorize('gpw','review')).ok,true);
  write('profiles.json','{');
  assert.equal((await authorize('gpw','review')).ok,false);
});

test('roles use separate obligations and local citations, without exporting code or granting execution',async t=>{
  gpwFixture(t);
  const auth=await authorize('gpw','brief');
  assert.ok(auth.ok);
  const sources=assignmentSources(auth.context);
  assert.doesNotMatch(JSON.stringify(sources),/private body/);
  const deliverables=new Set<string>();
  for (const role of Object.keys(roles) as Role[]) {
    const brief=prepareAssignment({...auth.context,role,sources,objective:'Payment review'});
    assert.equal(brief.role,role);
    assert.equal(brief.documents.length,7);
    assert.equal(brief.documents.find(d=>d.kind==='business')!.line,4);
    assert.match(brief.limits[0]!,/Planning only/);
    deliverables.add(brief.deliverable);
  }
  assert.equal(deliverables.size,6);
});

test('an assignment detects a newly introduced module and invalidates old source citations',async t=>{
  const {write,cfg,save}=gpwFixture(t);
  mkdirSync(join(dirname(process.env.GPW_PROFILE_FILE!),'src'));
  Object.assign(cfg,{discover:['src']});
  save();
  const before=await authorize('gpw','brief',undefined,'Payment routing');
  assert.ok(before.ok);
  write('src/paymentRouting.ts','export function routePayment() { return "secret"; }');
  assert.equal((await authorize('gpw','brief',before.context.revision,'Payment routing')).ok,false);
  const after=await authorize('gpw','brief',undefined,'Payment routing');
  assert.ok(after.ok);
  const brief=prepareAssignment({...after.context,sources:assignmentSources(after.context),role:'full-stack',objective:'Payment routing'});
  assert.equal(brief.code[0]?.path,'src/paymentRouting.ts');
  assert.doesNotMatch(JSON.stringify(brief),/secret/);
  assert.equal((await authorize('gpw','brief',before.context.revision,'Unrelated report')).ok,true);
});

test('workers reject context-free reviews and flag missing change evidence',async t=>{
  gpwFixture(t);
  const auth=await authorize('gpw','review');
  assert.ok(auth.ok);
  const input={lease:'x',result_id:'y',history:[],current:{status:'failed'},definition:{}};
  assert.throws(()=>reviewBatch([input]),/Missing application guidance/);
  const context=workerContext(auth.context);
  assert.throws(()=>reviewBatch([{...input,context:{...context,readings:context.readings.slice(1)}}]),/Missing application guidance/);
  const [review]=reviewBatch([{...input,context}]);
  assert.match(review!.finding.suggestions[0]!,/require evidence/);
  assert.equal(review!.revision,auth.context.revision);
  assert.equal(review!.finding.quality_reference?.path,'quality.md');
});
