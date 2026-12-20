/** Predefined oracle kept outside the worker payload. Vary all object IDs,
 * shuffle case order, then score the full batch after the worker returns. */
import test from 'node:test';
import { strict as assert } from 'node:assert';
import { randomInt,randomUUID } from 'node:crypto';
import { reviewBatch, type Observation, type ReviewInput, type Finding } from '../apps/worker/src/qa-analysis.js';

test('Blind QA exercise with held-out labels and randomly assigned identifiers',()=>{
  const jobs:ReviewInput[]=[];
  const truth=new Map<string,{outcome:Finding['outcome'];confidence:Finding['confidence'];slow:boolean}>();
  const fail:Observation={status:'failed',message:'Expected 200, received 503',classification:'application_defect',
    failed_step:2,http_status:503,evidence:[{type:'http_transcript',hash:'transcript-1'}]};
  const pass:Observation={status:'passed',duration_ms:200,evidence:[{type:'http_transcript',hash:'ok'}]};
  const add=(r:Observation,h:Observation[],outcome:Finding['outcome'],confidence:Finding['confidence']='unknown',slow=false)=>{
    const id=randomUUID();
    jobs.push({result_id:id,lease:randomUUID(),current:{...r,result_id:id},definition:{description:'Check response',steps:[{expected_status:200}]},
      history:h.map(o=>({...o,result_id:randomUUID(),execution_id:randomUUID(),execution_key:randomUUID()})),
      context:{application:'fixture',revision:'v1',require_evidence:true,guidance:['Use synthetic data.'],
        readings:['rules','playbook','charter','quality','features','regulations','business'].map(kind=>({kind,path:kind+'.md',line:1,extract:'Synthetic.'}))}});
    truth.set(id,{outcome,confidence,slow});
  };
  add(fail,[fail],'repeat','high');
  add(fail,[{...fail,failed_step:3}],'unmatched');
  add(fail,[{...fail,http_status:504}],'unmatched');
  add(fail,[{...fail,classification:'test_data_problem'}],'unmatched');
  add(fail,[{...fail,status:'error'}],'unmatched');
  add({...fail,message:''},[fail],'insufficient');
  add(fail,[],'insufficient');
  add({...fail,message:'Expected 201, received 503'},[fail],'unmatched');
  add({...fail,message:'Timeout /items/123 at 2025-12-14T00:00:00Z'},[{...fail,message:'Timeout /items/456 at 2026-01-02T12:25:56Z'}],'repeat','high');
  add({...fail,message:'Timeout /items/123'},[{...fail,message:'Timeout /orders/123'}],'unmatched');
  add({...fail,message:'GET https://example.invalid/items?mode=credit'},[{...fail,message:'GET https://example.invalid/items?mode=debit'}],'unmatched');
  add({...fail,message:'expected "ABC" got "abc"'},[{...fail,message:'expected "abc" got "ABC"'}],'unmatched');
  add({...fail,message:'Request '+randomUUID()+' took 4000 ms'},[{...fail,message:'Request '+randomUUID()+' took 5000 ms'}],'repeat','high');
  add({...fail,evidence:[]},[{...fail,evidence:[]}],'repeat','medium');
  add({...fail,failed_step:null},[{...fail,failed_step:null,evidence:[]}],'repeat','medium');
  add({...fail,failed_step:null,evidence:[{type:'screenshot',hash:'generic'},{type:'http_transcript',hash:'one'}]},
    [{...fail,failed_step:null,evidence:[{type:'screenshot',hash:'generic'},{type:'http_transcript',hash:'two'}]}],'repeat','medium');
  add({...pass,duration_ms:1500},[pass,pass,pass,{...pass,duration_ms:100000}],'passed','unknown',true);
  add({...pass,duration_ms:1500},[pass,pass],'passed');
  add({...pass,duration_ms:1199},[pass,pass,pass],'passed');
  add({status:'skipped'},[fail],'inconclusive');
  add({status:'blocked'},[pass],'inconclusive');
  add({status:'timed_out',message:'request timed out'},[pass],'unmatched');
  add(pass,[fail],'passed');
  add({...fail,message:'GET /accounts/403 denied'},[{...fail,message:'GET /accounts/404 denied'}],'repeat','high');
  for(let i=jobs.length-1;i>0;i--){
    const j=randomInt(i+1); [jobs[i],jobs[j]]=[jobs[j]!,jobs[i]!];
  }
  const outputs=reviewBatch(jobs);
  const errors=[];
  for (const {result_id,finding} of outputs) {
    const expected=truth.get(result_id)!;
    const actual={outcome:finding.outcome,confidence:finding.confidence,slow:finding.suggestions.some(s=>s.includes('slowest'))};
    if (JSON.stringify(actual)!==JSON.stringify(expected)) errors.push({expected,actual});
    truth.delete(result_id);
  }
  console.log('Blind score',jobs.length-errors.length,'/',jobs.length);
  assert.equal(truth.size,0);
  assert.deepEqual(errors,[]);
});
