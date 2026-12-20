import test from 'node:test';
import assert from 'node:assert/strict';
import { assessCase, compareFailure, normalizeFailure, review } from '../apps/worker/src/qa-analysis.js';
import { diagnose } from '../apps/api/src/gpw-diagnosis.js';

test('normalizes variable values when comparing errors', () => {
  assert.equal(normalizeFailure('Request https://app.test/items/123 failed'), normalizeFailure('Request https://app.test/items/456 failed'));
});

test('reports matching failures with their prior run references', () => {
  const notes = compareFailure(
    { status: 'failed', message: 'HTTP 500 from /orders/123' },
    [{ status: 'failed', message: 'HTTP 500 from /orders/456', execution_key: 'run-previous' }],
  );
  assert.match(notes.join(' '), /matches 1 prior failed result/);
  assert.match(notes.join(' '), /run-previous/);
});

test('does not compare passing results and flags missing case documentation', () => {
  assert.deepEqual(compareFailure({ status: 'passed', message: 'ok' }, []), []);
  assert.ok(assessCase({}).some((note) => note.includes('add a clear description')));
});

test('HTTP codes, endpoints, classifications, step numbers and outcomes distinguish failures', () => {
  const r = { status:'failed', message:'HTTP 500 from https://demo/orders/123', failed_step:2, classification:'application_defect' };
  const different = [
    {...r,status:'passed'}, {...r,status:'skipped'}, {...r,classification:'script_problem'},
    {...r,message:r.message.replace('500','404')}, {...r,message:r.message.replace('orders','items')},
    {...r,failed_step:3},
  ];
  assert.match(compareFailure(r,different).join(' '),/No matching/);
  assert.match(compareFailure({...r,message:''},[{...r,message:''}]).join(' '),/no error message/);
});

test('assessment uses a recent median and recognises checks authored on steps', () => {
  const f = review({result_id:'test',lease:'lease',
    definition:{description:'Read',steps:[{expected_status:200}]},
    current:{status:'passed',duration_ms:5000,evidence:[{type:'log',hash:'a'}]},
    history:[200,250,300,10000].map(duration_ms=>({status:'passed',duration_ms}))});
  assert.equal(f.baseline_ms,275);
  assert.equal(f.suggestions.length,1);
  assert.match(f.suggestions[0]!,/slowest/);
});

test('message alone is a medium confidence match, conflicting HTTP evidence is excluded', () => {
  const current={status:'failed',message:'unexpected response',http_status:500};
  const f=review({result_id:'test',lease:'lease',definition:{},current,history:[
    {...current,http_status:404},{...current,http_status:null},
  ]});
  assert.equal(f.confidence,'medium');
  assert.equal(f.matches.length,1);
});

test('the analyst gets bounded observations without the raw response or stored evidence', async () => {
  const finding=review({result_id:'test',lease:'x',definition:{},history:[],
    current:{status:'failed',message:'private body',http_status:500,evidence:[{type:'log',hash:'private hash'}]}});
  const args={finding,application:'demo',environment:'staging',case_key:'one',duration_ms:23,method:'http',status:'failed',version:null};
  const reply=await diagnose(args,async facts=>{
    assert.doesNotMatch(facts,/private/);
    assert.equal(JSON.parse(facts).http_status,500);
    return {hypothesis:'Investigate service error',supporting_facts:['HTTP 500'],missing_information:['Service logs'],next_checks:[]};
  });
  assert.equal(reply.supporting_facts[0],'HTTP 500');
  await assert.rejects(diagnose(args,async ()=>({unsupported:'guess'})));
});
