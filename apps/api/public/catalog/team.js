'use strict';
const el=id=>document.getElementById(id);
const application=decodeURIComponent(location.pathname.split('/')[2]);
const name=encodeURIComponent(application);
el('app').textContent=application;
const escapeText=value=>String(value??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const pill=status=>'<span class="pill '+escapeText(status)+'">'+escapeText(status)+'</span>';
const list=items=>'<ul>'+items.map(s=>'<li>'+escapeText(s)+'</li>').join('')+'</ul>';
const date=s=>new Date(s).toLocaleString();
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
    '<small>'+escapeText(b.limits.join(' '))+'</small>':'';
}
function render(m){
  const fingerprint=JSON.stringify(m);
  if(fingerprint===latest)return;
  latest=fingerprint;
  const open=[...document.querySelectorAll('details[open]')].map(node=>node.id);
  const k=m.knowledge;
  const stop=['planning','monitoring','retrying','checking','attention','blocked'].includes(m.status);
  const retry=['attention','verified'].includes(m.status);
  const report=m.run_id?'<a href="/catalog/gpw.html?run='+encodeURIComponent(m.run_id)+'">Open evidence report</a>':'';
  const done=m.steps.filter(s=>s.state==='ready').length;
  el('detail').innerHTML='<section><div class="row"><h2>'+escapeText(m.objective)+'</h2><div>'+pill(m.status)+'</div></div>'+
    '<p>'+escapeText(m.environment)+' · '+m.case_keys.length+(m.case_keys.length===1?' case':' cases')+' · '+m.requested_workers+(m.requested_workers===1?' worker requested':' workers requested')+'</p>'+
    '<small>Guidance '+escapeText(m.revision.slice(0,12))+' · Updated '+date(m.updated_at)+'</small>'+
    (m.reason?'<p>'+escapeText(m.reason)+'</p>':'')+
    (m.status==='monitoring'?'<p>Next check '+date(m.next_check)+'</p>':'')+
    (m.deployment_id?'<p>'+escapeText(m.operation)+' · <code>'+escapeText(m.approved_ref)+'</code></p>':'')+
    '<p>'+report+'</p>'+(stop?'<button data-action="stop">Stop future work</button> ':'')+
    (retry?'<button data-action="retry">Run checks again</button>':'')+
    (m.status==='checking'?'<small>Stopping future work leaves the current run in progress.</small>':'')+'</section>'+
    '<section><h2>Team progress · '+done+'/6</h2>'+m.steps.map(s=>
      '<details id="'+s.id+'"><summary>'+escapeText(roles[s.role])+' &nbsp;'+pill(s.state)+'</summary><p>'+
      escapeText(s.worker_id||'Awaiting worker')+' · '+escapeText(s.dependencies.map(d=>roles[d]).join(' + ')||'First assignment')+'</p>'+
      showBrief(s.brief)+escapeText(s.blocked_reason)+'</details>').join('')+'</section>'+
    '<section><h2>Application knowledge</h2><details id="impact"><summary>Related code and changes</summary>'+
    (k.changed.length?list(k.changed.map(x=>'Changed · '+x)):'')+
    (k.impact.some(i=>i.score)?k.impact.filter(i=>i.score).map(i=>'<b>'+escapeText(i.path)+'</b>'+list([...i.routes,...i.symbols.map(s=>s.name+' · line '+s.line+(s.calls.length?' → '+s.calls.join(', '):''))])).join(''):'No matching symbols in the indexed files.')+
    '</details><details id="history"><summary>Previous reviews</summary>'+list(k.history.map(h=>h.key+' · '+h.reviewed+' reviewed · '+h.non_passes+' non-passes · '+h.repeats+' repeats'+(h.mean_ms!=null?' · '+h.mean_ms+' ms average':'')))+
    list(k.lessons.map(l=>l.case_key+' · '+l.outcome+' · '+(l.same_revision?'same revision':'earlier revision')))+'</details>'+
    '<details id="checks"><summary>Verification history</summary>'+list(m.lessons.map(l=>date(l.recorded_at)+' · '+l.case_key+' · '+l.outcome+' · '+l.evidence_count+' evidence items'))+'</details>'+
    '<details id="events"><summary>Activity</summary>'+list(m.events.map(e=>date(e.at)+' · '+e.status+' '+(e.run_id||e.ticket||'')))+'</details></section>';
  for(const id of open)if(el(id))el(id).open=true;
  el('detail').querySelectorAll('[data-action]').forEach(btn=>btn.onclick=async()=>{
    btn.disabled=true;
    try{await api('missions/'+m.id+'/control',{application,action:btn.dataset.action});await refresh()}
    catch(e){error(e)}finally{btn.disabled=false}
  });
}
async function refresh(){
  const data=await api('missions?application='+name);
  const live=await api('portal/'+name+'/api/v1/ui/live');
  const active=live.executions.filter(e=>['running','preparing'].includes(e.status));
  const online=live.workers.filter(w=>w.status!=='offline').length;
  el('pool').textContent=online+' workers online · '+new Set(active.map(e=>e.worker_id).filter(Boolean)).size+' running here';
  el('running').innerHTML=active.map(e=>'<p><a href="/#/run/'+encodeURIComponent(e.run_id||e.id)+'">'+escapeText(e.worker_id||e.name)+'</a> · '+e.done+'/'+e.total+' complete · '+e.failed+' failed · '+escapeText(e.current_case_key)+'</p>').join('');
  if(!initialized){
    const c=await api('context/'+name);
    if(!c.ready)throw Error(c.reason);
    roles=Object.fromEntries(c.roles.map(r=>[r.id,r.title]));
    for(const r of c.roles)el('role').add(new Option(r.title+' · brief',r.id));
    for(const env of data.environments)el('environment').add(new Option(env.name,env.key));
    el('hint').textContent=c.sources.length+' application sources checked · '+c.revision.slice(0,12);
    el('submit').disabled=false;
    initialized=true;
    const id=new URLSearchParams(location.search).get('delivery');
    chosen=id||data.missions[0]?.id;
    try{localStorage.setItem('te.app',application)}catch{}
  }
  el('recent').innerHTML=data.missions.map(m=>'<button data-id="'+m.id+'" class="'+(m.id===chosen?'current':'')+'">'+
    escapeText(m.objective)+'<small>'+escapeText(m.environment)+' · '+escapeText(m.status)+'</small></button>').join('')||'No deliveries yet.';
  el('recent').querySelectorAll('button').forEach(b=>b.onclick=()=>select(b.dataset.id));
  if(briefId){
    const id=briefId,b=await api('assignments/'+id);
    if(id!==briefId||b.application!==application)return;
    el('detail').innerHTML='<section><h2>'+escapeText(roles[b.role])+'</h2>'+pill(b.status)+showBrief(b.brief)+escapeText(b.blocked_reason)+'</section>';
  }else if(chosen){
    const id=chosen,m=await api('missions/'+encodeURIComponent(id));
    if(id===chosen&&m.application===application)render(m);
  }
}
function select(id){
  latest='';chosen=id;briefId=null;el('error').textContent='';el('detail').replaceChildren();
  history.replaceState(null,'','?delivery='+encodeURIComponent(id));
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
        b.onclick=()=>{el('keys').value=[...new Set([...keys(),item.key])].join(', ');el('search').value='';el('matches').replaceChildren()};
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
    const link=(id,text)=>'<a href="/catalog/gpw.html?run='+encodeURIComponent(id)+'">'+escapeText(text)+'</a>';
    el('tickets').innerHTML=data.issues.map(i=>{
      const page=i.page_url&&/^https:\/\//.test(i.page_url)?' · <a href="'+escapeText(i.page_url)+'" rel="noopener">Confluence</a>':'';
      return '<details><summary>'+escapeText(i.case_key)+' · '+escapeText(i.environment)+' · '+pill(i.state.replaceAll('_',' '))+'</summary>'+
        '<small>GPW-'+escapeText(i.id.slice(0,12))+' · '+i.occurrences+' runs · Last seen '+date(i.last_seen)+' · '+escapeText(i.publication)+'</small>'+
        '<p>'+escapeText(i.observation)+'</p><p>'+escapeText(i.next_step)+'</p>'+
        link(i.run_id,'Failure evidence')+(i.later_pass?' · '+link(i.later_pass,'Later pass'):'')+page+
        (i.review_integrity==='legacy'?'<small>This review predates the new integrity checks.</small>':'')+'</details>';
    }).join('');
    cursor=data.next;el('moreIssues').hidden=!cursor;
  }catch(e){el('tickets').replaceChildren();el('issueNote').textContent=e.message}
  finally{el('refreshIssues').disabled=false}
}
el('issues').ontoggle=()=>{if(el('issues').open)showIssues()};
el('refreshIssues').onclick=()=>showIssues();
el('moreIssues').onclick=()=>showIssues(cursor);
async function poll(){
  try{if(!document.hidden)await refresh()}catch(e){error(e);el('detail').replaceChildren();latest=''}
  finally{setTimeout(poll,5000)}
}
poll();
