import test from 'node:test';
import assert from 'node:assert/strict';
import { publishPage, destination, type Publication } from '../apps/api/src/gpw-confluence.js';
import { review } from '../apps/worker/src/qa-analysis.js';

const config={base:'https://example.invalid/wiki',engine:'https://engine.invalid',token:'private-token',
  email:'agent@example.org',spaceId:'11',parentId:'22'};
const item:Publication={
  issue_key:'a'.repeat(64),application_key:'demo',case_key:'Check <orders>',environment:'test',
  execution_id:'x1',test_case_id:'c1',latest_result:'result1',observed_at:new Date(),occurrences:1,
  finding:review({result_id:'result1',lease:'lease',definition:{},history:[],
    current:{status:'failed',message:'secret request payload'}}),
};

test('Confluence creates one child, recovers a lost response, then versions the page on recurrence',async()=>{
  let page:any=null;
  const writes:string[]=[];
  const request:typeof fetch=async (url,init)=>{
    if (init?.method==='GET') return Response.json(String(url).includes('/pages?')?{results:page?[{id:'100'}]:[]}:page);
    const b=JSON.parse(String(init?.body));
    writes.push(init!.method!);
    assert.doesNotMatch(b.body.value,/secret request payload|private-token|<orders>/);
    assert.match(b.body.value,/execution-results\/result\d\/steps/);
    if (!page) assert.equal(b.parentId,'22');
    else assert.equal(b.version.number,2);
    page={...page,...b,id:'100',body:{storage:b.body},version:{number:1}};
    return Response.json(page);
  };
  const url=await publishPage(config,item,request);
  assert.equal(await publishPage(config,item,request),url);
  await publishPage(config,{...item,latest_result:'result2'},request);
  assert.deepEqual(writes,['POST','PUT']);
  page.parentId='999';
  await assert.rejects(publishPage(config,item,request),/not the generated report/);
});

test('unconfigured applications never inherit another application destination',()=>{
  assert.equal(destination('not-configured-gpw-test'),null);
});
