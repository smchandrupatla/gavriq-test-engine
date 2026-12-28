'use strict';
// The GPW board inside the Workers View (#/workers/gpw). It used to be two pages: team.html (the delivery
// board, /team/<app>/) and gpw.html (the QA briefing of one run). Owner decision 2026-12-24: one screen.
// app.js loads this file on first use and calls gpwBoardMount / gpwBriefing; both return a node to attach.
function gpwBoardMount(application,delivery){
const root=document.createElement('div');
root.className='gpw-root';
root.innerHTML=`<p class="muted small" id="gpw-hint">Checking the application guidance…</p>
<section class="card" aria-labelledby="gpw-pool"><div class="hp-body"><b id="gpw-pool"></b><div id="gpw-running"></div></div></section>
<section class="card"><div class="hp-body"><details id="gpw-issues"><summary>QA issues and recovery evidence</summary>
<p id="gpw-issueNote" class="muted small"></p><div id="gpw-tickets"></div>
<div class="hp-actions"><button type="button" class="btn" id="gpw-refreshIssues">Refresh issues</button>
<button type="button" class="btn" id="gpw-moreIssues" hidden>Next 20</button></div></details></div></section>
<p id="gpw-error" class="gpw-error" role="alert"></p>
<div class="gpw-board">
<div><section class="card"><div class="card-head"><h2>Assign work</h2></div><div class="hp-body">
<form id="gpw-new">
<label for="gpw-goal">Objective</label><textarea required minlength="3" maxlength="1000" rows="3" id="gpw-goal" placeholder="Describe the outcome to verify"></textarea>
<label for="gpw-role">Assignment</label><select id="gpw-role"><option value="">Delivery team · six roles</option></select>
<div id="gpw-scope">
<label for="gpw-environment">Environment</label><select id="gpw-environment" required></select>
<label for="gpw-keys">Test case keys</label><textarea required id="gpw-keys" rows="2" placeholder="Separate keys with commas"></textarea>
<label for="gpw-search">Find a case</label><input type="search" id="gpw-search" placeholder="Find a case by name or key"><div class="gpw-list" id="gpw-matches"></div>
<div class="gpw-row"><div><label for="gpw-count">Run workers</label><input id="gpw-count" type="number" min="1" max="60" value="1" required></div>
<div><label for="gpw-interval">Repeat</label><select id="gpw-interval"><option value="">Once</option><option value="60">Hourly</option><option value="1440">Daily</option></select></div></div>
<p class="muted small">Checks start after all six briefs are ready. Repeats pause on failure. Code changes and releases require separate approval.</p>
</div><button id="gpw-submit" disabled class="btn primary">Start delivery</button>
</form></div></section>
<section class="card"><div class="card-head"><h2>Recent deliveries</h2></div><div id="gpw-recent" class="gpw-list hp-body"></div></section></div>
<div id="gpw-detail"><section class="card"><div class="card-head"><h2>Delivery progress</h2></div><p class="hp-body">Choose a delivery to see the workers, dependencies and test evidence.</p></section></div>
</div>`;
const el=id=>root.querySelector('#'+CSS.escape('gpw-'+id));
const name=encodeURIComponent(application);
const escapeText=value=>String(value??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const pill=status=>'<span class="badge '+escapeText(status)+'">'+escapeText(status)+'</span>';
const list=items=>'<ul>'+items.map(s=>'<li>'+escapeText(s)+'</li>').join('')+'</ul>';
const date=s=>new Date(s).toLocaleString();
const briefing=run=>'#/workers/gpw?run='+encodeURIComponent(run);
const error=e=>{el('error').textContent=e.message};
let chosen,roles={},initialized=false,latest='',briefId,searchTimer;
async function api(path,body){
  const response=await fetch('/api/v1/gpw/'+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
  const json=await response.json();
  if(!response.ok)throw Error(json.error||'Request failed');
  return json.data;
}
function showBrief(b) {
  return b?'<h3>'+escapeText(b.deliverable)+'</h3>'+list(b.steps)+'<b>Application requirements</b>'+list(b.requirements)+
    '<b>Sources</b>'+list(b.documents.map(x=>x.path+' · line '+x.line+' · '+(x.heading||x.kind)))+
    '<p class="muted small">'+escapeText(b.limits.join(' '))+'</p>':'';
}
function render(m){
  const fingerprint=JSON.stringify(m);
  if(fingerprint===latest)return;
  latest=fingerprint;
  const open=[...root.querySelectorAll('details[open]')].map(node=>node.id.slice(4)).filter(Boolean);
  const k=m.knowledge;
  const stop=['planning','monitoring','retrying','checking','attention','blocked'].includes(m.status);
  const retry=['attention','verified'].includes(m.status);
  const report=m.run_id?'<a href="'+briefing(m.run_id)+'">Open evidence report</a>':'';
  const done=m.steps.filter(s=>s.state==='ready').length;
  el('detail').innerHTML='<section class="card"><div class="card-head"><h2>'+escapeText(m.objective)+'</h2>'+pill(m.status)+'</div><div class="hp-body">'+
    '<p>'+escapeText(m.environment)+' · '+m.case_keys.length+(m.case_keys.length===1?' case':' cases')+' · '+m.requested_workers+(m.requested_workers===1?' worker requested':' workers requested')+'</p>'+
    '<p class="muted small">Guidance '+escapeText(m.revision.slice(0,12))+' · Updated '+date(m.updated_at)+'</p>'+
    (m.reason?'<p>'+escapeText(m.reason)+'</p>':'')+
    (m.status==='monitoring'?'<p>Next check '+date(m.next_check)+'</p>':'')+
    (m.deployment_id?'<p>'+escapeText(m.operation)+' · <code>'+escapeText(m.approved_ref)+'</code></p>':'')+
    '<p>'+report+'</p><div class="hp-actions">'+(stop?'<button type="button" class="btn" data-gpw="stop">Stop future work</button> ':'')+
    (retry?'<button type="button" class="btn" data-gpw="retry">Run checks again</button>':'')+'</div>'+
    (m.status==='checking'?'<p class="muted small">Stopping future work leaves the current run in progress.</p>':'')+'</div></section>'+
    '<section class="card"><div class="card-head"><h2>Team progress · '+done+'/6</h2></div><div class="hp-body">'+m.steps.map(s=>
      '<details id="gpw-'+escapeText(s.id)+'"><summary>'+escapeText(roles[s.role])+' &nbsp;'+pill(s.state)+'</summary><p>'+
      escapeText(s.worker_id||'Awaiting worker')+' · '+escapeText(s.dependencies.map(d=>roles[d]).join(' + ')||'First assignment')+'</p>'+
      showBrief(s.brief)+escapeText(s.blocked_reason)+'</details>').join('')+'</div></section>'+
    '<section class="card"><div class="card-head"><h2>Application knowledge</h2></div><div class="hp-body"><details id="gpw-impact"><summary>Related code and changes</summary>'+
    (k.changed.length?list(k.changed.map(x=>'Changed · '+x)):'')+
    (k.impact.some(i=>i.score)?k.impact.filter(i=>i.score).map(i=>'<b>'+escapeText(i.path)+'</b>'+list([...i.routes,...i.symbols.map(s=>s.name+' · line '+s.line+(s.calls.length?' → '+s.calls.join(', '):''))])).join(''):'No matching symbols in the indexed files.')+
    '</details><details id="gpw-history"><summary>Previous reviews</summary>'+list(k.history.map(h=>h.key+' · '+h.reviewed+' reviewed · '+h.non_passes+' non-passes · '+h.repeats+' repeats'+(h.mean_ms!=null?' · '+h.mean_ms+' ms average':'')))+
    list(k.lessons.map(l=>l.case_key+' · '+l.outcome+' · '+(l.same_revision?'same revision':'earlier revision')))+'</details>'+
    '<details id="gpw-checks"><summary>Verification history</summary>'+list(m.lessons.map(l=>date(l.recorded_at)+' · '+l.case_key+' · '+l.outcome+' · '+l.evidence_count+' evidence items'))+'</details>'+
    '<details id="gpw-events"><summary>Activity</summary>'+list(m.events.map(e=>date(e.at)+' · '+e.status+' '+(e.run_id||e.ticket||'')))+'</details></div></section>';
  for(const id of open)if(el(id))el(id).open=true;
  el('detail').querySelectorAll('[data-gpw]').forEach(btn=>btn.onclick=async()=>{
    btn.disabled=true;
    try{await api('missions/'+m.id+'/control',{application,action:btn.dataset.gpw});await refresh()}
    catch(e){error(e)}finally{btn.disabled=false}
  });
}
async function refresh(){
  const data=await api('missions?application='+name);
  const live=await api('portal/'+name+'/api/v1/ui/live');
  const active=live.executions.filter(e=>['running','preparing'].includes(e.status));
  const online=live.workers.filter(w=>w.status!=='offline').length;
  el('pool').textContent=online+' workers online · '+new Set(active.map(e=>e.worker_id).filter(Boolean)).size+' running here';
  el('running').innerHTML=active.map(e=>'<p><a href="#/run/'+encodeURIComponent(e.run_id||e.id)+'">'+escapeText(e.worker_id||e.name)+'</a> · '+e.done+'/'+e.total+' complete · '+e.failed+' failed · '+escapeText(e.current_case_key)+'</p>').join('');
  if(!initialized){
    const c=await api('context/'+name);
    if(!c.ready)throw Error(c.reason);
    roles=Object.fromEntries(c.roles.map(r=>[r.id,r.title]));
    for(const r of c.roles)el('role').add(new Option(r.title+' · brief',r.id));
    for(const env of data.environments)el('environment').add(new Option(env.name,env.key));
    el('hint').textContent=c.sources.length+' application sources checked · '+c.revision.slice(0,12);
    el('submit').disabled=false;
    initialized=true;
    chosen=delivery||data.missions[0]?.id;
  }
  el('recent').innerHTML=data.missions.map(m=>'<button type="button" data-id="'+escapeText(m.id)+'" class="'+(m.id===chosen?'current':'')+'"'+(m.id===chosen?' aria-current="true"':'')+'>'+
    escapeText(m.objective)+'<small>'+escapeText(m.environment)+' · '+escapeText(m.status)+'</small></button>').join('')||'No deliveries yet.';
  el('recent').querySelectorAll('button').forEach(b=>b.onclick=()=>select(b.dataset.id));
  if(briefId){
    const id=briefId,b=await api('assignments/'+id);
    if(id!==briefId||b.application!==application)return;
    el('detail').innerHTML='<section class="card"><div class="card-head"><h2>'+escapeText(roles[b.role])+'</h2>'+pill(b.status)+'</div><div class="hp-body">'+showBrief(b.brief)+escapeText(b.blocked_reason)+'</div></section>';
  }else if(chosen){
    const id=chosen,m=await api('missions/'+encodeURIComponent(id));
    if(id===chosen&&m.application===application)render(m);
  }
}
function select(id){
  latest='';chosen=id;briefId=null;el('error').textContent='';el('detail').replaceChildren();
  // Keep the console's route; only the chosen delivery changes (no hashchange, so no re-render).
  history.replaceState(null,'','#/workers/gpw?delivery='+encodeURIComponent(id));
  refresh().catch(error);
}
el('role').onchange=()=>{
  const brief=!!el('role').value;
  el('scope').hidden=brief;
  el('scope').querySelectorAll('input,select,textarea').forEach(i=>i.disabled=brief);
  el('submit').textContent=brief?'Prepare brief':'Start delivery';
};
const keys=()=>[...new Set(el('keys').value.split(/[,\s]+/).filter(Boolean))];
el('search').oninput=()=>{
  clearTimeout(searchTimer);
  const q=el('search').value;
  el('matches').replaceChildren();
  if(!q.trim())return;
  searchTimer=setTimeout(async()=>{
    try{
      const found=await api('cases?application='+name+'&q='+encodeURIComponent(q));
      if(q!==el('search').value)return;
      for(const item of found.slice(0,6)){
        const b=document.createElement('button');b.type='button';b.textContent=item.key+' · '+item.name;
        b.onclick=()=>{el('keys').value=[...new Set([...keys(),item.key])].join(', ');el('search').value='';el('matches').replaceChildren();el('keys').focus()};
        el('matches').append(b);
      }
    }catch(e){error(e)}
  },250);
};
el('new').onsubmit=async e=>{
  e.preventDefault();el('submit').disabled=true;el('error').textContent='';
  try{
    const objective=el('goal').value.trim(),role=el('role').value;
    if(role){
      briefId=(await api('assignments',{application,objective,role})).id;
      chosen=null;latest='';await refresh();
    }else{
      const result=await api('missions',{application,objective,environment:el('environment').value,case_keys:keys(),
        requested_workers:Number(el('count').value),monitor_minutes:Number(el('interval').value)||undefined});
      select(result.id);
    }
  }catch(e){error(e)}finally{el('submit').disabled=false}
};
let cursor;
async function showIssues(before){
  el('refreshIssues').disabled=true;el('moreIssues').hidden=true;
  try{
    const data=await api('issues/'+name+(before?'?before='+encodeURIComponent(before):''));
    if(data.application!==application)throw Error('Unexpected application');
    el('issueNote').textContent=data.total+' failure groups · '+(data.publishing_configured?'Confluence reporting configured':'Local reporting only')+
      '. A later pass shows a successful rerun. It does not establish the root cause.';
    const link=(id,text)=>'<a href="'+briefing(id)+'">'+escapeText(text)+'</a>';
    el('tickets').innerHTML=data.issues.map(i=>{
      const page=i.page_url&&/^https:\/\//.test(i.page_url)?' · <a href="'+escapeText(i.page_url)+'" rel="noopener">Confluence</a>':'';
      return '<details><summary>'+escapeText(i.case_key)+' · '+escapeText(i.environment)+' · '+pill(i.state.replaceAll('_',' '))+'</summary>'+
        '<p class="muted small">GPW-'+escapeText(i.id.slice(0,12))+' · '+i.occurrences+' runs · Last seen '+date(i.last_seen)+' · '+escapeText(i.publication)+'</p>'+
        '<p>'+escapeText(i.observation)+'</p><p>'+escapeText(i.next_step)+'</p>'+
        link(i.run_id,'Failure evidence')+(i.later_pass?' · '+link(i.later_pass,'Later pass'):'')+page+
        (i.review_integrity==='legacy'?'<p class="muted small">This review predates the new integrity checks.</p>':'')+'</details>';
    }).join('');
    cursor=data.next;el('moreIssues').hidden=!cursor;
  }catch(e){el('tickets').replaceChildren();el('issueNote').textContent=e.message}
  finally{el('refreshIssues').disabled=false}
}
el('issues').ontoggle=()=>{if(el('issues').open)showIssues()};
el('refreshIssues').onclick=()=>showIssues();
el('moreIssues').onclick=()=>showIssues(cursor);
// The board polls only while it is on screen: leaving the tab detaches it and the next tick stops.
async function poll(){
  if(!root.isConnected)return;
  try{if(!document.hidden)await refresh()}catch(e){error(e);el('detail').replaceChildren();latest=''}
  finally{setTimeout(poll,5000)}
}
setTimeout(poll,0);
return root;
}

// The QA briefing of one run (formerly gpw.html?run=<id>): scope, findings and follow-up, printable.
function gpwBriefing(runId){
const main=document.createElement('div');
main.className='gpw-briefing';
main.setAttribute('aria-live','polite');
main.textContent='Loading the QA briefing…';
const id=encodeURIComponent(runId);
const endpoint='/api/v1/gpw/runs/'+id;
function add(parent,tag,text,cls){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(text!=null)node.textContent=text;
  parent.appendChild(node);
  return node;
}
function slide(label,title){
  const section=add(main,'section',null,'card gpw-slide');
  const body=add(section,'div',null,'hp-body');
  add(body,'div','QA briefing   /   '+label,'muted small');
  add(body,'h2',title);
  return body;
}
function render(report){
  main.replaceChildren();
  const nav=add(main,'div',null,'hp-actions gpw-noprint');
  add(nav,'a','← GPW board','btn').href='#/workers/gpw';
  add(nav,'a','Open run','btn').href='#/run/'+id;
  add(nav,'a','Report JSON','btn').href=endpoint;
  const print=add(nav,'button','Print or save PDF','btn');print.type='button';print.onclick=()=>window.print();
  const title=report.application||'Test execution';
  const summary=slide('01   Scope',title);
  add(summary,'h3',[report.environment||report.environment_id,report.run_id].filter(Boolean).join(' · '));
  add(summary,'p',report.state+' · '+report.assessment.replaceAll('_',' '));
  const counts=add(summary,'dl',null,'kv');
  for(const [key,n] of Object.entries({Planned:report.totals.cases,Reported:report.totals.reported,Passed:report.totals.passed,Failed:report.failures,Reviewed:report.reviewed,Recurring:report.repeats})){
    add(counts,'dt',key);add(counts,'dd',n);
  }
  add(summary,'p',report.totals.skipped+' skipped · '+report.totals.without_evidence+' verdicts missing evidence · '+report.executions.length+(report.executions.length===1?' execution':' executions'));
  add(summary,'p','Snapshot taken '+new Date().toLocaleString()+'. Reload for new results.','muted small');
  const failures=report.items.filter(x=>['failed','timed_out','error'].includes(x.status));
  const issues=slide('02   Findings',report.failures+' failed · '+report.repeats+' recurring');
  if(!failures.length)add(issues,'p','No failed cases were recorded in this snapshot.');
  for(const item of failures.slice(0,10)){
    const row=add(issues,'article',null,'gpw-finding');
    add(row,'a',item.case_key+' · '+item.case_name).href='#/run/'+encodeURIComponent(item.execution_id);
    add(row,'p',item.finding?.observation||item.classification||item.status);
    const f=item.finding;
    add(row,'p',f?.matches.length
      ? 'Matches in '+f.matches.length+' of '+f.compared+' earlier runs. Match confidence is '+f.confidence+'.'
      : f?.summary||'Review '+item.review_status,'muted small');
    add(row,'a','Steps and evidence').href='/api/v1/execution-results/'+encodeURIComponent(item.result_id)+'/steps';
  }
  if(failures.length>10)add(issues,'p','Showing 10 of '+failures.length+'. Open the run for all results.');
  const actions=slide('03   Follow-up','Recommended checks');
  for(const item of report.focus){
    const row=add(actions,'article',null,'gpw-finding');
    add(row,'h3',item.case_key);add(row,'p',item.action);add(row,'p',item.acceptance,'muted small');
  }
  const suggestions=[...new Set(report.items.flatMap(i=>i.finding?.suggestions||[]))];
  if(suggestions.length){
    add(actions,'h3','Test improvements');
    const list=add(actions,'ul');
    for(const suggestion of suggestions.slice(0,8))add(list,'li',suggestion);
  }else if(!report.focus.length)add(actions,'p','No follow-up recorded in the completed reviews.');
}
fetch(endpoint).then(res=>{if(!res.ok)throw new Error();return res.json();})
  .then(({data})=>render(data)).catch(()=>{main.textContent='Could not load this run. Check the run link and reload.';});
return main;
}
